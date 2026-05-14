package handler

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// H4 audit Issue 8 — /version endpoint smoke. Asserts the closure
// emits exactly the injected version string + a trailing newline (so
// `curl https://api.metricguard.io/version` prints cleanly without
// requiring `tr -d`) and sets text/plain so the response isn't
// auto-detected as HTML.
func TestVersionHandler_WritesInjectedVersionPlaintext(t *testing.T) {
	for _, tc := range []struct {
		name    string
		version string
	}{
		{name: "real semver", version: "v0.2.0-a18bf711"},
		{name: "dev fallback", version: "dev"},
		{name: "empty (release contract violation, but handler must not panic)", version: ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodGet, "/version", nil)
			rec := httptest.NewRecorder()

			VersionHandler(tc.version).ServeHTTP(rec, req)

			resp := rec.Result()
			defer resp.Body.Close()

			if resp.StatusCode != http.StatusOK {
				t.Fatalf("expected 200, got %d", resp.StatusCode)
			}
			if got := resp.Header.Get("Content-Type"); !strings.HasPrefix(got, "text/plain") {
				t.Errorf("expected text/plain Content-Type, got %q", got)
			}
			if got := resp.Header.Get("Cache-Control"); got != "no-store" {
				t.Errorf("expected Cache-Control: no-store, got %q", got)
			}
			body, _ := io.ReadAll(resp.Body)
			want := tc.version + "\n"
			if string(body) != want {
				t.Errorf("body = %q, want %q", string(body), want)
			}
		})
	}
}
