package middleware

import (
	"context"
	"crypto/subtle"
	"net/http"
)

// adminAttemptedIDKey carries the SafePrefix of the X-Admin-User-ID header
// from a rejected AdminGuard attempt up to AuditLog. Because context values
// flow only downstream (parent → child), AuditLog must pre-allocate a
// *string and seed it into the request context; AdminGuard writes through
// the pointer on failure. (rank=75)
type adminAttemptedIDKey struct{}

// WithAdminAttemptedIDSink returns a copy of ctx with a fresh *string slot
// that AdminGuard will write into on a rejected admin attempt. AuditLog
// calls this once per request before the inner handler chain runs and
// reads back the *string after the chain returns. Returns the modified
// ctx + the pointer to read after the chain runs.
func WithAdminAttemptedIDSink(ctx context.Context) (context.Context, *string) {
	sink := new(string)
	return context.WithValue(ctx, adminAttemptedIDKey{}, sink), sink
}

// adminAttemptedIDSink returns the AuditLog-provided sink pointer if one
// is registered, nil otherwise. AdminGuard short-circuits when nil.
func adminAttemptedIDSink(ctx context.Context) *string {
	if v, ok := ctx.Value(adminAttemptedIDKey{}).(*string); ok {
		return v
	}
	return nil
}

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
				// rank=75: record the attempted X-Admin-User-ID prefix on the
				// AuditLog-provided sink so the post-chain audit line carries
				// "who tried" without leaking the raw header. The write itself
				// is constant-time relative to the success branch (a pointer
				// store on a fixed-size string), so the G1-23 timing-oracle
				// protection is preserved.
				if sink := adminAttemptedIDSink(r.Context()); sink != nil {
					*sink = SafePrefix(userID)
				}
				w.Header().Set("Content-Type", "application/json; charset=utf-8")
				w.WriteHeader(http.StatusForbidden)
				_, _ = w.Write([]byte(`{"error":"forbidden"}`))
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}
