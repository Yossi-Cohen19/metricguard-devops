package middleware

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/metricguard/api/internal/handler"
)

// ProGuard is middleware that enforces tier-based access control.
// It reads the org's tier from the DB and injects it into context.
// Endpoints can then check the tier to gate PRO-only features.
//
// G1-01: the tier context key is owned by the `handler` package
// (`handler.TierKey()`) so the SARIF upload handler and this middleware
// share one type identity — previously each defined its own
// unexported `contextKey string` type and `context.WithValue` compared
// keys by identity, not name, so the SARIF size-cap lookup silently
// missed and capped Enterprise uploads at the 10 MB free-tier limit.
//
// G1-07: errors from the licenses SELECT are now distinguished. A
// pgx.ErrNoRows (no provisioned license for this org) falls through to
// the "free" default — same as the pre-Sprint-29 behaviour. Any other
// error is logged at ERROR level and surfaced to the caller as 503
// rather than silently downgrading a paying customer to free tier.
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

			// G4-12: scan_limit dropped in migration 017 — column was
			// orphaned once CheckScanLimit retired in Sprint 29.
			var tier string
			var scanCount int
			err := db.QueryRow(ctx,
				`SELECT tier, scan_count FROM licenses WHERE org_id = $1 AND active = true ORDER BY created_at DESC LIMIT 1`,
				orgID,
			).Scan(&tier, &scanCount)

			switch {
			case err == nil:
				// happy path
			case errors.Is(err, pgx.ErrNoRows):
				// No row — caller does not have a provisioned license.
				// Fall through with free tier so the next-in-chain gate
				// (RequireCreditOrPro / RequirePro) returns the
				// right 402/upgrade prompt.
				tier = "free"
				scanCount = 0
			default:
				// Transient infra error — connection drop, statement
				// timeout under load, replica lag. Don't silently
				// downgrade a paying customer; surface 503 so the
				// client retries.
				log.Error("ProGuard: tier lookup failed", "error", err, "org_id", orgID)
				w.Header().Set("Content-Type", "application/json; charset=utf-8")
				w.WriteHeader(http.StatusServiceUnavailable)
				_, _ = w.Write([]byte(`{"error":"tier lookup unavailable","retry_after":"1s"}`))
				return
			}

			ctx = context.WithValue(r.Context(), handler.TierKey(), tier)
			ctx = context.WithValue(ctx, scanCountKey, scanCount)
			next.ServeHTTP(w, r.WithContext(ctx))
		})
	}
}

// Local context key for scan-count metadata. Kept middleware-private
// because no handler reads it today; the formerly-exposed
// `CheckScanLimit` middleware was retired in Sprint 29 (G1-06 — never
// wired into any route group) and the `scan_limit` column was dropped
// in migration 017 (G4-12).
type scanCounterKey string

const (
	scanCountKey scanCounterKey = "scan_count"
)

// RequirePro rejects requests from free-tier orgs with 402 Payment Required.
func RequirePro(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		tier, _ := r.Context().Value(handler.TierKey()).(string)
		if tier != "pro" && tier != "enterprise" {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusPaymentRequired)
			_, _ = w.Write([]byte(`{"error":"SaaS Dashboard and advanced analytics are available for PRO users only.","upgrade_url":"https://metricguard.io/pricing"}`))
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
			tier, _ := r.Context().Value(handler.TierKey()).(string)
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
