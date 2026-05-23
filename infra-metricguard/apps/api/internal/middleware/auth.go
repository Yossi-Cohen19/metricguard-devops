package middleware

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/metricguard/api/internal/handler"
	"github.com/metricguard/api/internal/license"
)

// writeAuthError sends a JSON error response with the right
// Content-Type. The pre-Sprint-29 code used `http.Error(w, body, ...)`
// for 401/403 responses, which sets `Content-Type: text/plain;
// charset=utf-8` even when the body is JSON — third-party clients
// (and the CLI's OpenAPI parser) mis-classified the response. (G1-14)
func writeAuthError(w http.ResponseWriter, status int, body string) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_, _ = w.Write([]byte(body))
}

// LicenseAuth validates the X-License-Key header and injects org_id into context.
func LicenseAuth(db *pgxpool.Pool, log *slog.Logger) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			key := strings.TrimSpace(r.Header.Get("X-License-Key"))
			if key == "" {
				writeAuthError(w, http.StatusUnauthorized, `{"error":"X-License-Key header required"}`)
				return
			}

			ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
			defer cancel()

			var orgID string
			var active, legacyKey bool
			var expiresAt time.Time

			// B-1: look up by SHA-256(key), never the raw key. The plaintext
			// `key` column is dropped once the dual-read rollout completes
			// (migration 021); key_hash is the only credential at rest.
			err := db.QueryRow(ctx,
				`SELECT org_id, active, expires_at, legacy_key FROM licenses WHERE key_hash = $1`,
				license.HashKey(key),
			).Scan(&orgID, &active, &expiresAt, &legacyKey)

			if err != nil {
				if !errors.Is(err, pgx.ErrNoRows) {
					// Transient infra failure (connection drop, statement
					// timeout, replica lag). Returning 401 here tells the CLI
					// its key is invalid during a DB blip; surface 503 so it
					// retries instead.
					log.Error("auth: license lookup failed", "error", err)
					writeAuthError(w, http.StatusServiceUnavailable, `{"error":"service temporarily unavailable","retry_after":"1s"}`)
					return
				}
				log.Info("auth: license not found", "key_prefix", SafePrefix(key))
				writeAuthError(w, http.StatusUnauthorized, `{"error":"invalid license key"}`)
				return
			}

			if !active || time.Now().After(expiresAt) {
				writeAuthError(w, http.StatusForbidden, `{"error":"license expired or inactive"}`)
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
