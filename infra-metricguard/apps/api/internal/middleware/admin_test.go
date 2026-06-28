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
//
// P5-ADMIN-001 (pre-launch Phase 5): AdminGuard now requires BOTH a
// matching X-Admin-User-ID AND a matching X-Admin-Secret. The user-id
// alone is a knowable Clerk identifier (it leaks via JWT `sub`, Clerk
// URLs, org-member listings) — treating it as a bearer credential let a
// direct call to the public API reach /api/v1/admin/* with no Clerk
// session and no license key. The shared secret (proxy-injected,
// never browser-visible) closes that hole. Mirrors the existing
// MG_INTERNAL_PROVISION_TOKEN proxy-secret pattern.

func TestAdminGuard_Table(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name      string
		uidHeader string
		secHeader string
		uidConfig string
		secConfig string
		want      int
	}{
		// Happy path — both legs match.
		{"both_match", "admin1", "s3cret", "admin1", "s3cret", http.StatusOK},

		// P5-ADMIN-001 core: a correct (knowable) user id is NOT enough
		// without the shared secret.
		{"uid_match_secret_missing", "admin1", "", "admin1", "s3cret", http.StatusForbidden},
		{"uid_match_secret_wrong", "admin1", "nope", "admin1", "s3cret", http.StatusForbidden},

		// A correct secret with the wrong / missing user id is also rejected.
		{"uid_wrong_secret_match", "attacker", "s3cret", "admin1", "s3cret", http.StatusForbidden},
		{"uid_missing_secret_match", "", "s3cret", "admin1", "s3cret", http.StatusForbidden},
		{"both_headers_missing", "", "", "admin1", "s3cret", http.StatusForbidden},

		// G1-23 sentinel pins — an empty configured value on EITHER leg
		// fails closed via the internal sentinel (no short-circuit, so
		// timing matches a configured-but-wrong rejection). Production
		// can never reach these (config.Validate refuses to start), but
		// dev / mis-config must still deny.
		{"secret_unconfigured_failclosed", "admin1", "", "admin1", "", http.StatusForbidden},
		{"uid_unconfigured_failclosed", "", "s3cret", "", "s3cret", http.StatusForbidden},
		{"both_unconfigured_failclosed", "admin1", "s3cret", "", "", http.StatusForbidden},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			ok := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				w.WriteHeader(http.StatusOK)
				_, _ = w.Write([]byte("inner"))
			})
			guarded := AdminGuard(tc.uidConfig, tc.secConfig)(ok)

			req := httptest.NewRequest(http.MethodGet, "/admin/anything", nil)
			if tc.uidHeader != "" {
				req.Header.Set("X-Admin-User-ID", tc.uidHeader)
			}
			if tc.secHeader != "" {
				req.Header.Set("X-Admin-Secret", tc.secHeader)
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
// a constant-time compare under crypto/subtle on BOTH the user-id and the
// secret leg. A reviewer who is tempted to "simplify" either leg to
// `userID == expected` would re-open the G1-23 timing oracle, and a
// microbenchmark for timing-variance is too flaky to stand on. This
// source-regex assertion is the cheaper, deterministic pin.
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
	// Both legs must be constant-time — pin at least two compares so a
	// future edit that drops the secret leg to `==` is caught.
	if n := strings.Count(src, "subtle.ConstantTimeCompare"); n < 2 {
		t.Fatalf("admin.go must constant-time-compare BOTH the user-id and the secret leg; found %d ConstantTimeCompare call(s), want >= 2", n)
	}
	for _, banned := range []string{"userID ==", "secret ==", "bytes.Equal("} {
		if strings.Contains(src, banned) {
			t.Fatalf("admin.go must not use %q for header comparison — reopens G1-23 timing oracle", banned)
		}
	}
}
