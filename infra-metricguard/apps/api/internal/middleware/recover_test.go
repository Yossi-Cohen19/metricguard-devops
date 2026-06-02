package middleware

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
)

// Audit batch rank=23 — MaskedRecoverer regression pins.
//
// Three behaviors matter:
//   1. A panic in the downstream handler turns into a 500 JSON envelope
//      and emits a slog "panic recovered" record carrying the panic value
//      + the stack. No bytes leak to stderr (chimw.Recoverer used to).
//   2. http.ErrAbortHandler must re-panic — chi's signal to abort the
//      handler without sending a response.
//   3. The slog.Logger is the only sink — passing a MaskingHandler-
//      wrapped logger keeps secrets out of structured logs (covered by
//      the existing logmask_test.go; here we just verify the record is
//      passed through, not the masking pipeline).

// capRecorder is a slog.Handler that buffers every record so the tests
// can read what was logged without racing the test runner.
type capRecorder struct {
	mu      sync.Mutex
	records []slog.Record
}

func (c *capRecorder) Enabled(_ context.Context, _ slog.Level) bool { return true }
func (c *capRecorder) Handle(_ context.Context, r slog.Record) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.records = append(c.records, r.Clone())
	return nil
}
func (c *capRecorder) WithAttrs(_ []slog.Attr) slog.Handler { return c }
func (c *capRecorder) WithGroup(_ string) slog.Handler      { return c }

func TestMaskedRecoverer_PanicReturns500JSONAndLogs(t *testing.T) {
	rec := &capRecorder{}
	log := slog.New(rec)

	handler := MaskedRecoverer(log)(http.HandlerFunc(func(_ http.ResponseWriter, _ *http.Request) {
		panic("oops mg_pro_secret_abc123 stack-trace-may-contain")
	}))

	// Capture stderr around the call so we can assert NO bytes leak there.
	// chimw.Recoverer wrote the stack to os.Stderr — MaskedRecoverer must not.
	origStderr := os.Stderr
	r, w, err := os.Pipe()
	if err != nil {
		t.Fatalf("os.Pipe: %v", err)
	}
	os.Stderr = w
	defer func() { os.Stderr = origStderr }()

	req := httptest.NewRequest(http.MethodGet, "/boom", nil)
	rr := httptest.NewRecorder()
	handler.ServeHTTP(rr, req)

	// Close the writer end so the reader returns EOF and we can drain.
	_ = w.Close()
	stderr, _ := io.ReadAll(r)
	os.Stderr = origStderr

	if rr.Code != http.StatusInternalServerError {
		t.Fatalf("status: got %d want 500", rr.Code)
	}
	if got := rr.Header().Get("Content-Type"); !strings.HasPrefix(got, "application/json") {
		t.Fatalf("content-type: got %q want application/json…", got)
	}
	var body map[string]string
	if err := json.Unmarshal(rr.Body.Bytes(), &body); err != nil {
		t.Fatalf("body unmarshal: %v (raw: %s)", err, rr.Body.String())
	}
	if body["error"] != "internal server error" {
		t.Fatalf("body: got %v want {error:'internal server error'}", body)
	}

	if len(stderr) != 0 {
		t.Fatalf("MaskedRecoverer leaked %d bytes to stderr; first 200: %q",
			len(stderr), string(stderr[:min(200, len(stderr))]))
	}

	rec.mu.Lock()
	defer rec.mu.Unlock()
	if len(rec.records) == 0 {
		t.Fatalf("expected at least one slog record, got 0")
	}
	found := false
	for _, r := range rec.records {
		if r.Message != "panic recovered" {
			continue
		}
		found = true
		hasPanic, hasStack := false, false
		r.Attrs(func(a slog.Attr) bool {
			switch a.Key {
			case "panic":
				hasPanic = strings.Contains(a.Value.String(), "oops mg_pro_secret_abc123")
			case "stack":
				hasStack = len(a.Value.String()) > 0
			}
			return true
		})
		if !hasPanic {
			t.Fatalf(`"panic" attr missing or empty in "panic recovered" record`)
		}
		if !hasStack {
			t.Fatalf(`"stack" attr missing or empty in "panic recovered" record`)
		}
	}
	if !found {
		t.Fatalf(`no slog record with message "panic recovered" found`)
	}
}

func TestMaskedRecoverer_ErrAbortHandlerRepanics(t *testing.T) {
	log := slog.New(slog.NewJSONHandler(io.Discard, nil))
	handler := MaskedRecoverer(log)(http.HandlerFunc(func(_ http.ResponseWriter, _ *http.Request) {
		panic(http.ErrAbortHandler)
	}))

	defer func() {
		v := recover()
		if v == nil {
			t.Fatalf("expected re-panic of http.ErrAbortHandler, recovered nil")
		}
		if !errors.Is(v.(error), http.ErrAbortHandler) {
			t.Fatalf("expected http.ErrAbortHandler, got %T %v", v, v)
		}
	}()

	req := httptest.NewRequest(http.MethodGet, "/abort", nil)
	rr := httptest.NewRecorder()
	handler.ServeHTTP(rr, req)
}

func TestMaskedRecoverer_PassesThroughNonPanicResponses(t *testing.T) {
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	handler := MaskedRecoverer(log)(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusTeapot)
		_, _ = w.Write([]byte("brewing"))
	}))
	rr := httptest.NewRecorder()
	handler.ServeHTTP(rr, httptest.NewRequest(http.MethodGet, "/tea", nil))
	if rr.Code != http.StatusTeapot {
		t.Fatalf("non-panic pass-through: got %d want 418", rr.Code)
	}
	if !bytes.Equal(rr.Body.Bytes(), []byte("brewing")) {
		t.Fatalf("non-panic body: got %q want \"brewing\"", rr.Body.String())
	}
}

func min(a, b int) int {
	if a < b {
		return a
	}
	return b
}
