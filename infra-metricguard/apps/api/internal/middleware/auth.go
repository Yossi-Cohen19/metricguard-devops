package middleware

import (
	"context"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/metricguard/api/internal/handler"
)

// LicenseAuth validates the X-License-Key header and injects org_id into context.
func LicenseAuth(db *pgxpool.Pool, log *slog.Logger) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			key := strings.TrimSpace(r.Header.Get("X-License-Key"))
			if key == "" {
				http.Error(w, `{"error":"X-License-Key header required"}`, http.StatusUnauthorized)
				return
			}

			ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
			defer cancel()

			var orgID string
			var active bool
			var expiresAt time.Time

			err := db.QueryRow(ctx,
				`SELECT org_id, active, expires_at FROM licenses WHERE key = $1`,
				key,
			).Scan(&orgID, &active, &expiresAt)

			if err != nil {
				log.Info("auth: license not found", "key_prefix", safePrefix(key))
				http.Error(w, `{"error":"invalid license key"}`, http.StatusUnauthorized)
				return
			}

			if !active || time.Now().After(expiresAt) {
				http.Error(w, `{"error":"license expired or inactive"}`, http.StatusForbidden)
				return
			}

			// Inject org_id into request context for downstream handlers
			ctx = context.WithValue(r.Context(), handler.OrgIDKey(), orgID)
			next.ServeHTTP(w, r.WithContext(ctx))
		})
	}
}

func safePrefix(key string) string {
	if len(key) <= 8 {
		return "***"
	}
	return key[:8] + "..."
}
