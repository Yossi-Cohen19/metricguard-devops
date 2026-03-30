package middleware

import (
	"crypto/subtle"
	"net/http"
)

// AdminGuard restricts access to admin-only endpoints.
// Compares the X-Admin-User-ID header against the configured admin user ID.
// Returns 403 Forbidden if the header is missing or doesn't match.
func AdminGuard(adminUserID string) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if adminUserID == "" {
				http.Error(w, `{"error":"admin access not configured"}`, http.StatusForbidden)
				return
			}

			userID := r.Header.Get("X-Admin-User-ID")
			if subtle.ConstantTimeCompare([]byte(userID), []byte(adminUserID)) != 1 {
				http.Error(w, `{"error":"forbidden"}`, http.StatusForbidden)
				return
			}

			next.ServeHTTP(w, r)
		})
	}
}
