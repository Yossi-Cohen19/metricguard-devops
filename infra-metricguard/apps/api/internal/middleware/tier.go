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
	"github.com/metricguard/api/internal/license"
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
			// BILLING-002: also read the billing-lifecycle fields so the
			// effective tier (below) downgrades a past-due / expired-grace
			// Enterprise org — this is the single upload-gate enforcement point
			// (RequirePro / RequireCreditOrPro both read the tier injected here).
			var tier, paymentStatus string
			var scanCount int
			var pastDueSince, graceUntil *time.Time
			err := db.QueryRow(ctx,
				`SELECT tier, scan_count, payment_status, past_due_since, grace_until FROM licenses WHERE org_id = $1 AND active = true ORDER BY created_at DESC LIMIT 1`,
				orgID,
			).Scan(&tier, &scanCount, &paymentStatus, &pastDueSince, &graceUntil)
			storedTier := tier

			switch {
			case err == nil:
				tier = string(license.AccessTierForActiveLicense(license.Tier(tier)))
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

			// BILLING-002: collapse stored tier + billing lifecycle into the
			// tier the API actually honors. A failed/canceled Enterprise sub
			// past its dunning/grace window is treated as credits here, so
			// uploads stop being free Enterprise the moment the window lapses
			// instead of waiting for the daily sweeper.
			if effective := string(license.EffectiveTier(
				license.Tier(tier), paymentStatus, pastDueSince, graceUntil, time.Now(),
			)); effective != tier {
				log.Info("ProGuard: effective tier downgrade",
					"org_id", orgID, "stored_tier", storedTier, "effective_tier", effective,
					"payment_status", paymentStatus)
				tier = effective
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
//   - credits          — a valid X-MG-Scan-Receipt skips metering once.
//     The redeemed receipt id is put into the request context so the handler
//     can restore it if upload storage fails. Otherwise, atomically reserve 1
//     credit; reservation_id is put into the request context so the handler can
//     complete it on success or release it on failure. If the CLI already
//     reserved (X-MG-Reservation-Id header), the existing reservation is reused.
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
				writeNoCredits(w, "no credits available — buy credits or upgrade to Enterprise")
				return
			}

			orgID, _ := r.Context().Value(handler.OrgIDKey()).(string)
			if orgID == "" {
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(http.StatusUnauthorized)
				_, _ = w.Write([]byte(`{"error":"org context required"}`))
				return
			}

			if receipt := r.Header.Get("X-MG-Scan-Receipt"); receipt != "" {
				if redeemUploadReceiptAtGate(r.Context(), db, log, receipt, orgID) {
					ctx := context.WithValue(r.Context(), handler.UploadReceiptIDKey(), receipt)
					next.ServeHTTP(w, r.WithContext(ctx))
					return
				}
				log.Warn("RequireCreditOrPro: scan receipt not redeemable; falling back to metered path",
					"org_id", orgID, "receipt", safeReceiptSuffix(receipt))
			}

			// Re-use a CLI-driven reservation if one was passed in — but ONLY
			// by ATOMICALLY claiming it here at the gate. Gate 0 #4 (post-R923
			// INFRA-001):
			//   v1 of this fix validated the header with a read-only
			//   `SELECT EXISTS(... status='pending' ...)` and then let the
			//   upload proceed. That left a TOCTOU double-use race (Codex
			//   BLOCK): two concurrent uploads could both pass the read, both
			//   store SARIF, and only the first completion would deduct a
			//   credit — one reserved credit paying for many uploads.
			//
			// The race-safe shape is a single transaction that flips the
			// reservation pending->completed via `UPDATE ... RETURNING` (only
			// ONE concurrent request can win the row) and deducts the held
			// credit in the same tx. Losers (forged / cross-org / completed /
			// expired / malformed / already-claimed-by-a-concurrent-request)
			// match zero rows and fall through to the normal metered path
			// below, which re-checks the credit balance (a zero-credit org
			// then gets 402). The handler is told via ReservationBilledKey not
			// to complete again, and to refund (not release) on a pre-storage
			// failure.
			if existing := r.Header.Get("X-MG-Reservation-Id"); existing != "" {
				if claimReservationAtGate(r.Context(), db, log, existing, orgID) {
					ctx := context.WithValue(r.Context(), handler.ReservationIDKey(), existing)
					ctx = context.WithValue(ctx, handler.ReservationBilledKey(), true)
					next.ServeHTTP(w, r.WithContext(ctx))
					return
				}
				log.Warn("RequireCreditOrPro: reservation header not claimable; falling back to metered path",
					"org_id", orgID, "reservation_id", existing)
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
	_, _ = w.Write([]byte(`{"error":"no_credits","message":"` + msg + `","upgrade_url":"https://metricguard.io/credits"}`))
}

// claimReservationAtGate atomically consumes a CLI-supplied reservation: it
// flips it pending->completed (only one concurrent request can win the row)
// and deducts the held credit, in a single transaction. Returns true only when
// THIS call claimed the reservation. A forged / cross-org / completed /
// expired / malformed id, or losing the race to a concurrent upload, returns
// false with no side effect, so the caller falls through to the metered path.
//
// Deducting both credits and reserved_credits converts the prior hold (placed
// when the reservation was created) into a spend. GREATEST(...,0) guards the
// reserved counter; a valid pending reservation guarantees credits >= 1.
func claimReservationAtGate(parent context.Context, db *pgxpool.Pool, log *slog.Logger, reservationID, orgID string) bool {
	ctx, cancel := context.WithTimeout(parent, 5*time.Second)
	defer cancel()

	tx, err := db.Begin(ctx)
	if err != nil {
		// On a DB error we conservatively decline the header claim and let the
		// metered path (which re-checks credits) decide — never a free pass.
		log.Error("claimReservationAtGate: begin tx", "error", err, "reservation_id", reservationID)
		return false
	}
	defer tx.Rollback(ctx)

	var claimed string
	// $1 is compared against a UUID column; a malformed id errors here, and a
	// non-pending / expired / cross-org id matches zero rows (pgx.ErrNoRows).
	if err := tx.QueryRow(ctx,
		`UPDATE scan_reservations
		 SET status = 'completed', completed_at = NOW()
		 WHERE id = $1 AND org_id = $2 AND status = 'pending' AND expires_at > NOW()
		 RETURNING id`,
		reservationID, orgID,
	).Scan(&claimed); err != nil {
		if !errors.Is(err, pgx.ErrNoRows) {
			log.Warn("claimReservationAtGate: claim query", "error", err, "reservation_id", reservationID)
		}
		return false
	}

	if _, err := tx.Exec(ctx,
		`UPDATE licenses
		 SET credits = credits - 1,
		     reserved_credits = GREATEST(0, reserved_credits - 1)
		 WHERE id = (SELECT id FROM licenses
		             WHERE org_id = $1 AND active = true LIMIT 1)`,
		orgID,
	); err != nil {
		log.Error("claimReservationAtGate: deduct credit", "error", err, "reservation_id", reservationID)
		return false
	}

	if err := tx.Commit(ctx); err != nil {
		log.Error("claimReservationAtGate: commit", "error", err, "reservation_id", reservationID)
		return false
	}
	return true
}

func redeemUploadReceiptAtGate(parent context.Context, db *pgxpool.Pool, log *slog.Logger, receiptID, orgID string) bool {
	ctx, cancel := context.WithTimeout(parent, 5*time.Second)
	defer cancel()

	var redeemed string
	if err := db.QueryRow(ctx,
		`UPDATE upload_receipts
		 SET status = 'redeemed', redeemed_at = NOW()
		 WHERE id = $1 AND org_id = $2 AND status = 'pending'
		 RETURNING id`,
		receiptID, orgID,
	).Scan(&redeemed); err != nil {
		if !errors.Is(err, pgx.ErrNoRows) {
			log.Warn("redeemUploadReceiptAtGate: redeem query",
				"error", err, "receipt", safeReceiptSuffix(receiptID))
		}
		return false
	}
	return true
}

func safeReceiptSuffix(receipt string) string {
	if len(receipt) <= 8 {
		return "***"
	}
	return "..." + receipt[len(receipt)-8:]
}
