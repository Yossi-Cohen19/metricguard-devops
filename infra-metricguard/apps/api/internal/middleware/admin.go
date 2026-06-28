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
// when no ADMIN_USER_ID / ADMIN_API_SECRET is configured. We feed it into
// the constant-time compare instead of short-circuiting so the response
// timing is identical to a configured-but-wrong rejection — closes the
// G1-23 timing oracle. Two distinct sentinels keep the two legs from ever
// matching each other when both are unconfigured.
const (
	adminGuardUnreachableSentinel       = "\x00admin-unconfigured\x00"
	adminGuardUnreachableSecretSentinel = "\x00admin-secret-unconfigured\x00"
)

// AdminGuard restricts access to admin-only endpoints.
//
// Defense in depth (P5-ADMIN-001): the request must present BOTH
//   - X-Admin-User-ID matching the configured ADMIN_USER_ID, AND
//   - X-Admin-Secret  matching the configured ADMIN_API_SECRET.
//
// The user id alone is a *knowable* identifier — a Clerk `user_*` id leaks
// via JWT `sub`, Clerk dashboard URLs, and org-member listings — so gating
// the public admin API on it alone let a direct (Clerk-bypassing,
// license-bypassing) call to api.metricguard.io read every tenant's data.
// The shared secret is held only by the API and the frontend's server-side
// proxy (never reaches the browser), mirroring the existing
// MG_INTERNAL_PROVISION_TOKEN pattern. Returns 403 Forbidden if either leg
// is missing or doesn't match.
//
// G1-23: in production the empty-config branches (ADMIN_USER_ID="" /
// ADMIN_API_SECRET="") are unreachable because config.Validate refuses to
// start (G1-05). In dev a short-circuit would let an external observer
// time-distinguish "unconfigured server" from "configured but wrong"; the
// constant-time compare runs in every case via the sentinels instead.
func AdminGuard(adminUserID, adminSecret string) func(http.Handler) http.Handler {
	expectedID := adminUserID
	if expectedID == "" {
		expectedID = adminGuardUnreachableSentinel
	}
	expectedSecret := adminSecret
	if expectedSecret == "" {
		expectedSecret = adminGuardUnreachableSecretSentinel
	}
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			userID := r.Header.Get("X-Admin-User-ID")
			secret := r.Header.Get("X-Admin-Secret")
			// Evaluate both legs unconditionally (no &&-short-circuit) so the
			// pair of constant-time compares always runs — a wrong user id
			// must not skip the secret compare and vice-versa, keeping the
			// G1-23 timing-oracle protection across both legs.
			idOK := subtle.ConstantTimeCompare([]byte(userID), []byte(expectedID)) == 1
			secretOK := subtle.ConstantTimeCompare([]byte(secret), []byte(expectedSecret)) == 1
			if !idOK || !secretOK {
				// rank=75: record the attempted X-Admin-User-ID prefix on the
				// AuditLog-provided sink so the post-chain audit line carries
				// "who tried" without leaking the raw header. The secret is
				// never recorded. The write itself is constant-time relative
				// to the success branch (a pointer store on a fixed-size
				// string), so the G1-23 timing-oracle protection is preserved.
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
