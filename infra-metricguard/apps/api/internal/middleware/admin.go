package middleware

import (
	"crypto/subtle"
	"net/http"
)

// adminGuardUnreachableSentinel is the impossible-to-match value used
// when no ADMIN_USER_ID is configured. We feed it into the
// constant-time compare instead of short-circuiting so the response
// timing is identical to a configured-but-wrong-ID rejection — closes
// the G1-23 timing oracle.
const adminGuardUnreachableSentinel = "\x00admin-unconfigured\x00"

// AdminGuard restricts access to admin-only endpoints.
// Compares the X-Admin-User-ID header against the configured admin user ID.
// Returns 403 Forbidden if the header is missing or doesn't match.
//
// G1-23: in production the empty-config branch (ADMIN_USER_ID="")
// is unreachable because config.Validate refuses to start. In dev
// the previous code's short-circuit `if adminUserID == ""` allowed
// an external observer to time-distinguish "unconfigured server"
// from "configured but wrong ID". The constant-time compare now
// runs in both cases. Production is also protected by
// config.Validate (G1-05).
func AdminGuard(adminUserID string) func(http.Handler) http.Handler {
	expected := adminUserID
	if expected == "" {
		expected = adminGuardUnreachableSentinel
	}
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			userID := r.Header.Get("X-Admin-User-ID")
			if subtle.ConstantTimeCompare([]byte(userID), []byte(expected)) != 1 {
				w.Header().Set("Content-Type", "application/json; charset=utf-8")
				w.WriteHeader(http.StatusForbidden)
				_, _ = w.Write([]byte(`{"error":"forbidden"}`))
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}
