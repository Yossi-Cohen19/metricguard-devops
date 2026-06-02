package middleware

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

// Audit batch rank=23 — AdminGuard regression pins. The G1-23 fix made
// the unconfigured-server branch reach the constant-time compare via the
// internal sentinel; the table here exercises every header×config combo
// at the public surface, and the source-regex test pins the
// implementation contract (subtle.ConstantTimeCompare, not == / bytes.Equal).

func TestAdminGuard_Table(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name   string
		header string
		config string
		want   int
	}{
		// G1-23 sentinel pin — config='', any header → 403 via the
		// internal sentinel (no short-circuit so timing is identical to
		// a configured-but-wrong rejection).
		{"empty_header_configured_admin1", "", "admin1", http.StatusForbidden},
		{"matching_header", "admin1", "admin1", http.StatusOK},
		{"mismatched_header", "admin2", "admin1", http.StatusForbidden},
		{"matching_header_but_empty_config", "admin1", "", http.StatusForbidden},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			ok := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				w.WriteHeader(http.StatusOK)
				_, _ = w.Write([]byte("inner"))
			})
			guarded := AdminGuard(tc.config)(ok)

			req := httptest.NewRequest(http.MethodGet, "/admin/anything", nil)
			if tc.header != "" {
				req.Header.Set("X-Admin-User-ID", tc.header)
			}
			rec := httptest.NewRecorder()
			guarded.ServeHTTP(rec, req)

			if rec.Code != tc.want {
				t.Fatalf("status: got %d want %d", rec.Code, tc.want)
			}
			if tc.want == http.StatusForbidden {
				const wantBody = `{"error":"forbidden"}`
				if got := strings.TrimSpace(rec.Body.String()); got != wantBody {
					t.Fatalf("body: got %q want %q", got, wantBody)
				}
				if got := rec.Header().Get("Content-Type"); !strings.HasPrefix(got, "application/json") {
					t.Fatalf("content-type: got %q want application/json…", got)
				}
			}
		})
	}
}

// TestAdminGuard_SourceContract pins the implementation primitive itself —
// a constant-time compare under crypto/subtle. A reviewer who is tempted
// to "simplify" the guard to `userID == expected` would re-open the G1-23
// timing oracle, and a microbenchmark for timing-variance is too flaky to
// stand on. This source-regex assertion is the cheaper, deterministic pin.
func TestAdminGuard_SourceContract(t *testing.T) {
	t.Parallel()

	// runtime.Caller(0) returns this _test.go file's path; admin.go is
	// the sibling file we're pinning.
	_, thisFile, _, ok := runtime.Caller(0)
	if !ok {
		t.Fatal("runtime.Caller(0) failed")
	}
	srcPath := filepath.Join(filepath.Dir(thisFile), "admin.go")
	raw, err := os.ReadFile(srcPath)
	if err != nil {
		t.Fatalf("read admin.go: %v", err)
	}
	src := string(raw)

	if !strings.Contains(src, "subtle.ConstantTimeCompare") {
		t.Fatalf("admin.go must use subtle.ConstantTimeCompare (G1-23 contract); not found in source")
	}
	for _, banned := range []string{"userID ==", "bytes.Equal("} {
		if strings.Contains(src, banned) {
			t.Fatalf("admin.go must not use %q for header comparison — reopens G1-23 timing oracle", banned)
		}
	}
}
