package middleware

import (
	"context"
	"log/slog"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/metricguard/api/internal/handler"
)

type tierContextKey string

const tierKey tierContextKey = "tier"
const scanLimitKey tierContextKey = "scan_limit"
const scanCountKey tierContextKey = "scan_count"

// TierKey returns the context key for the org tier.
func TierKey() tierContextKey { return tierKey }

// ProGuard is middleware that enforces tier-based access control.
// It reads the org's tier from the DB and injects it into context.
// Endpoints can then check the tier to gate PRO-only features.
func ProGuard(db *pgxpool.Pool, log *slog.Logger) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			orgID, _ := r.Context().Value(handler.OrgIDKey()).(string)
			if orgID == "" {
				next.ServeHTTP(w, r)
				return
			}

			ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
			defer cancel()

			var tier string
			var scanLimit, scanCount int
			err := db.QueryRow(ctx,
				`SELECT tier, scan_limit, scan_count FROM licenses WHERE org_id = $1 AND active = true ORDER BY created_at DESC LIMIT 1`,
				orgID,
			).Scan(&tier, &scanLimit, &scanCount)

			if err != nil {
				tier = "free"
				scanLimit = 10
				scanCount = 0
			}

			ctx = context.WithValue(r.Context(), tierKey, tier)
			ctx = context.WithValue(ctx, scanLimitKey, scanLimit)
			ctx = context.WithValue(ctx, scanCountKey, scanCount)
			next.ServeHTTP(w, r.WithContext(ctx))
		})
	}
}

// RequirePro rejects requests from free-tier orgs with 402 Payment Required.
func RequirePro(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		tier, _ := r.Context().Value(tierKey).(string)
		if tier != "pro" && tier != "enterprise" {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusPaymentRequired)
			w.Write([]byte(`{"error":"PRO subscription required","upgrade_url":"/settings"}`))
			return
		}
		next.ServeHTTP(w, r)
	})
}

// CheckScanLimit rejects SARIF uploads if the org has exceeded their scan limit.
func CheckScanLimit(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		tier, _ := r.Context().Value(tierKey).(string)
		if tier == "pro" || tier == "enterprise" {
			next.ServeHTTP(w, r)
			return
		}

		limit, _ := r.Context().Value(scanLimitKey).(int)
		count, _ := r.Context().Value(scanCountKey).(int)

		if count >= limit {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusTooManyRequests)
			w.Write([]byte(`{"error":"monthly scan limit reached","limit":` + itoa(limit) + `,"used":` + itoa(count) + `,"upgrade_url":"/settings"}`))
			return
		}

		next.ServeHTTP(w, r)
	})
}

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	buf := make([]byte, 0, 10)
	for n > 0 {
		buf = append([]byte{byte('0' + n%10)}, buf...)
		n /= 10
	}
	return string(buf)
}
