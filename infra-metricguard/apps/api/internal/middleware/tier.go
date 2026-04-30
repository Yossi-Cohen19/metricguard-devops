package middleware

import (
	"context"
	"log/slog"
	"net/http"
	"strconv"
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
			w.Write([]byte(`{"error":"SaaS Dashboard and advanced analytics are available for PRO users only.","upgrade_url":"https://metricguard.io/pricing"}`))
			return
		}
		next.ServeHTTP(w, r)
	})
}

// RequireCreditOrPro gates the SARIF upload endpoint under the v1.1+ billing
// model:
//
//   - pro / enterprise — pass through, no per-scan deduction.
//   - credits          — atomically reserve 1 credit; reservation_id is put
//                        into the request context so the handler can complete
//                        it on success or release it on failure.
//                        If the CLI already reserved (X-MG-Reservation-Id
//                        header), the existing reservation is reused.
//   - free / unknown   — 402 with `{error:"no_credits", upgrade_url}`.
//
// On insufficient credits the response body is `{error:"no_credits", ...}` so
// the CLI can surface a "💳 Out of credits" message verbatim.
func RequireCreditOrPro(db *pgxpool.Pool, log *slog.Logger) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			tier, _ := r.Context().Value(tierKey).(string)
			if tier == "pro" || tier == "enterprise" {
				next.ServeHTTP(w, r)
				return
			}
			if tier != "credits" {
				writeNoCredits(w, "free tier cannot upload — buy credits or upgrade to Enterprise")
				return
			}

			orgID, _ := r.Context().Value(handler.OrgIDKey()).(string)
			if orgID == "" {
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(http.StatusUnauthorized)
				_, _ = w.Write([]byte(`{"error":"org context required"}`))
				return
			}

			// Re-use a CLI-driven reservation if one was passed in.
			if existing := r.Header.Get("X-MG-Reservation-Id"); existing != "" {
				ctx := context.WithValue(r.Context(), handler.ReservationIDKey(), existing)
				next.ServeHTTP(w, r.WithContext(ctx))
				return
			}

			ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
			defer cancel()

			tx, err := db.Begin(ctx)
			if err != nil {
				log.Error("RequireCreditOrPro: begin tx", "error", err)
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(http.StatusInternalServerError)
				_, _ = w.Write([]byte(`{"error":"db error"}`))
				return
			}
			defer tx.Rollback(ctx)

			var credits, reserved int
			if err := tx.QueryRow(ctx,
				`SELECT credits, reserved_credits FROM licenses
				 WHERE org_id = $1 AND active = true FOR UPDATE`,
				orgID,
			).Scan(&credits, &reserved); err != nil {
				log.Error("RequireCreditOrPro: row lock", "error", err, "org_id", orgID)
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(http.StatusInternalServerError)
				_, _ = w.Write([]byte(`{"error":"db error"}`))
				return
			}

			if credits-reserved < 1 {
				writeNoCredits(w, "out of credits — buy more at /credits or upgrade to Enterprise")
				return
			}

			if _, err := tx.Exec(ctx,
				`UPDATE licenses SET reserved_credits = reserved_credits + 1 WHERE org_id = $1`,
				orgID,
			); err != nil {
				log.Error("RequireCreditOrPro: increment reserved", "error", err)
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(http.StatusInternalServerError)
				_, _ = w.Write([]byte(`{"error":"db error"}`))
				return
			}

			var reservationID string
			if err := tx.QueryRow(ctx,
				`INSERT INTO scan_reservations (org_id) VALUES ($1) RETURNING id`,
				orgID,
			).Scan(&reservationID); err != nil {
				log.Error("RequireCreditOrPro: create reservation", "error", err)
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(http.StatusInternalServerError)
				_, _ = w.Write([]byte(`{"error":"db error"}`))
				return
			}

			if err := tx.Commit(ctx); err != nil {
				log.Error("RequireCreditOrPro: commit", "error", err)
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(http.StatusInternalServerError)
				_, _ = w.Write([]byte(`{"error":"db error"}`))
				return
			}

			ctxNext := context.WithValue(r.Context(), handler.ReservationIDKey(), reservationID)
			next.ServeHTTP(w, r.WithContext(ctxNext))
		})
	}
}

func writeNoCredits(w http.ResponseWriter, msg string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusPaymentRequired)
	_, _ = w.Write([]byte(`{"error":"no_credits","message":"` + msg + `","upgrade_url":"https://dashboard.metricguard.io/credits"}`))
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
			w.Write([]byte(`{"error":"monthly scan limit reached","limit":` + strconv.Itoa(limit) + `,"used":` + strconv.Itoa(count) + `,"upgrade_url":"/settings"}`))
			return
		}

		next.ServeHTTP(w, r)
	})
}

