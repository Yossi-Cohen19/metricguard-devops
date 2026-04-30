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
			var active, legacyKey bool
			var expiresAt time.Time

			err := db.QueryRow(ctx,
				`SELECT org_id, active, expires_at, legacy_key FROM licenses WHERE key = $1`,
				key,
			).Scan(&orgID, &active, &expiresAt, &legacyKey)

			if err != nil {
				log.Info("auth: license not found", "key_prefix", SafePrefix(key))
				http.Error(w, `{"error":"invalid license key"}`, http.StatusUnauthorized)
				return
			}

			if !active || time.Now().After(expiresAt) {
				http.Error(w, `{"error":"license expired or inactive"}`, http.StatusForbidden)
				return
			}

			// Surface a deprecation header on every authenticated response
			// from a legacy mg_pro_* key. The CLI prints it as a warning;
			// the dashboard surfaces a yellow banner asking the user to
			// regenerate their key.
			if legacyKey {
				w.Header().Set("X-MG-Deprecated", "Your license key uses the deprecated mg_pro_* format. Regenerate at dashboard.metricguard.io/settings (90-day grace period).")
			}

			// Inject org_id into request context for downstream handlers
			ctx = context.WithValue(r.Context(), handler.OrgIDKey(), orgID)
			next.ServeHTTP(w, r.WithContext(ctx))
		})
	}
}

