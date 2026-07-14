package middleware

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"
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

// RequirePro rejects requests that are not entitled to Enterprise-only routes.
func RequirePro(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		tier, _ := r.Context().Value(handler.TierKey()).(string)
		if tier != "pro" && tier != "enterprise" {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusPaymentRequired)
			_, _ = w.Write([]byte(`{"error":"This feature is available with Enterprise.","upgrade_url":"https://metricguard.io/pricing"}`))
			return
		}
		next.ServeHTTP(w, r)
	})
}

// RequireCreditOrPro gates the SARIF upload endpoint under the v1.1+ billing
// model:
//
//   - pro / enterprise — pass through, no per-scan deduction.
//   - credits: validate a supplied receipt/reservation, or confirm
//     one standalone credit is available. The handler consumes the identity or
//     meters the standalone upload in the same transaction as report storage.
//   - free / unknown   — 402 with `{error:"no_credits", upgrade_url}`.
//
// X-MG-Idempotency-Key is checked before any receipt, reservation, or wallet
// mutation. New clients always send it; requests without it remain supported
// during the staged CLI/API rollout.
//
// On insufficient credits the response body is `{error:"no_credits", ...}` so
// the CLI can surface a "💳 Out of credits" message verbatim.
func RequireCreditOrPro(db *pgxpool.Pool, log *slog.Logger) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			tier, _ := r.Context().Value(handler.TierKey()).(string)
			orgID, _ := r.Context().Value(handler.OrgIDKey()).(string)
			idempotencyKey := strings.TrimSpace(r.Header.Get("X-MG-Idempotency-Key"))
			if idempotencyKey != "" && orgID == "" {
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(http.StatusUnauthorized)
				_, _ = w.Write([]byte(`{"error":"org context required"}`))
				return
			}

			// Claim the durable org/key row before touching receipts or credits.
			// Other workers wait on the row without retaining a pool connection;
			// the owner renews a short lease while the handler is live.
			var idemClaim *uploadIdempotencyClaim
			if idempotencyKey != "" {
				var replay *uploadIdempotencyReplay
				var err error
				idemClaim, replay, err = acquireUploadIdempotency(
					r.Context(), db, orgID, idempotencyKey,
				)
				if err != nil {
					if errors.Is(err, errInvalidUploadIdempotencyKey) {
						writeUploadConflict(w)
					} else {
						log.Error("RequireCreditOrPro: idempotency unavailable", "error", err, "org_id", orgID)
						writeJSONError(w, http.StatusServiceUnavailable, "upload unavailable")
					}
					return
				}
				if replay != nil {
					writeUploadReplay(w, replay)
					return
				}
				var stopHeartbeat func()
				r, stopHeartbeat = idemClaim.attach(r, db)
				defer stopHeartbeat()
			}

			if tier == "pro" || tier == "enterprise" {
				next.ServeHTTP(w, r)
				return
			}
			if tier != "credits" {
				if idemClaim != nil {
					idemClaim.clear(db)
				}
				writeNoCredits(w, "no credits available — buy credits or upgrade to Enterprise")
				return
			}
			if orgID == "" {
				if idemClaim != nil {
					idemClaim.clear(db)
				}
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(http.StatusUnauthorized)
				_, _ = w.Write([]byte(`{"error":"org context required"}`))
				return
			}

			if receipt := r.Header.Get("X-MG-Scan-Receipt"); receipt != "" {
				valid, err := validateUploadReceiptAtGate(r.Context(), db, receipt, orgID)
				if err != nil {
					if idemClaim != nil {
						idemClaim.clear(db)
					}
					log.Error("RequireCreditOrPro: receipt validation unavailable", "error", err, "org_id", orgID)
					writeJSONError(w, http.StatusServiceUnavailable, "upload unavailable")
					return
				}
				if valid {
					ctx := context.WithValue(r.Context(), handler.UploadReceiptIDKey(), receipt)
					next.ServeHTTP(w, r.WithContext(ctx))
					return
				}
				if idemClaim != nil {
					idemClaim.clear(db)
				}
				log.Warn("RequireCreditOrPro: supplied scan receipt not redeemable", "org_id", orgID)
				writeUploadConflict(w)
				return
			}

			// Supplied identities are validated here without mutation. The
			// handler claims/deducts the reservation in the same transaction as
			// report storage, closing both the double-use race and the crash gap
			// between gate billing and durable storage.
			if existing := r.Header.Get("X-MG-Reservation-Id"); existing != "" {
				valid, err := validateReservationAtGate(r.Context(), db, existing, orgID)
				if err != nil {
					if idemClaim != nil {
						idemClaim.clear(db)
					}
					log.Error("RequireCreditOrPro: reservation validation unavailable", "error", err, "org_id", orgID)
					writeJSONError(w, http.StatusServiceUnavailable, "upload unavailable")
					return
				}
				if valid {
					ctx := context.WithValue(r.Context(), handler.ReservationIDKey(), existing)
					next.ServeHTTP(w, r.WithContext(ctx))
					return
				}
				if idemClaim != nil {
					idemClaim.clear(db)
				}
				log.Warn("RequireCreditOrPro: supplied reservation not claimable", "org_id", orgID)
				writeUploadConflict(w)
				return
			}

			available, err := hasAvailableCredit(r.Context(), db, orgID)
			if err != nil {
				if idemClaim != nil {
					idemClaim.clear(db)
				}
				log.Error("RequireCreditOrPro: balance validation unavailable", "error", err, "org_id", orgID)
				writeJSONError(w, http.StatusServiceUnavailable, "upload unavailable")
				return
			}
			if !available {
				if idemClaim != nil {
					idemClaim.clear(db)
				}
				writeNoCredits(w, "out of credits — buy more at /credits or upgrade to Enterprise")
				return
			}
			ctxNext := context.WithValue(r.Context(), handler.UploadMeteredKey(), true)
			next.ServeHTTP(w, r.WithContext(ctxNext))
		})
	}
}

var errInvalidUploadIdempotencyKey = errors.New("invalid upload idempotency key")

type uploadIdempotencyReplay struct {
	reportID string
	status   int
	message  string
}

var (
	uploadIdempotencyLease             = 30 * time.Second
	uploadIdempotencyHeartbeatInterval = 10 * time.Second
	uploadIdempotencyWait              = 65 * time.Second
	uploadIdempotencyPollInterval      = 250 * time.Millisecond
	uploadIdempotencyMaxPollInterval   = time.Second
)

// uploadIdempotencyClaim is a durable, renewable ownership token. It does not
// retain a pgxpool connection while the handler stores and parses the report,
// so a full pool of unrelated uploads cannot deadlock on nested DB work.
type uploadIdempotencyClaim struct {
	orgID string
	key   string
	owner string
}

func acquireUploadIdempotency(
	parent context.Context,
	db *pgxpool.Pool,
	orgID, key string,
) (*uploadIdempotencyClaim, *uploadIdempotencyReplay, error) {
	if !validUploadIdempotencyKey(key) {
		return nil, nil, errInvalidUploadIdempotencyKey
	}
	ctx, cancel := context.WithTimeout(context.WithoutCancel(parent), uploadIdempotencyWait)
	defer cancel()
	owner := uuid.NewString()
	claim := &uploadIdempotencyClaim{orgID: orgID, key: key, owner: owner}
	var inserted bool
	err := db.QueryRow(ctx,
		`INSERT INTO sarif_upload_idempotency
		 (org_id, idempotency_key, owner_token, lease_expires_at)
		 VALUES ($1, $2, $3, NOW() + ($4 * INTERVAL '1 millisecond'))
		 ON CONFLICT (org_id, idempotency_key) DO NOTHING
		 RETURNING true`,
		orgID, key, owner, int64(uploadIdempotencyLease/time.Millisecond),
	).Scan(&inserted)
	if err == nil && inserted {
		return claim, nil, nil
	}
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return nil, nil, err
	}

	pollDelay := uploadIdempotencyPollInterval
	for {
		var state, reportID, message string
		var status int
		var leaseExpires time.Time
		err = db.QueryRow(ctx,
			`SELECT state, COALESCE(report_id::text, ''),
			        COALESCE(response_status, 0), COALESCE(response_message, ''),
			        lease_expires_at
			 FROM sarif_upload_idempotency
			 WHERE org_id = $1 AND idempotency_key = $2`,
			orgID, key,
		).Scan(&state, &reportID, &status, &message, &leaseExpires)
		if errors.Is(err, pgx.ErrNoRows) {
			err = db.QueryRow(ctx,
				`INSERT INTO sarif_upload_idempotency
				 (org_id, idempotency_key, owner_token, lease_expires_at)
				 VALUES ($1, $2, $3, NOW() + ($4 * INTERVAL '1 millisecond'))
				 ON CONFLICT (org_id, idempotency_key) DO NOTHING
				 RETURNING true`,
				orgID, key, owner, int64(uploadIdempotencyLease/time.Millisecond),
			).Scan(&inserted)
			if err == nil && inserted {
				return claim, nil, nil
			}
			if err != nil && !errors.Is(err, pgx.ErrNoRows) {
				return nil, nil, err
			}
			continue
		}
		if err != nil {
			return nil, nil, err
		}
		if state == "completed" && reportID != "" && status != 0 {
			if message == "" {
				message = "report stored"
			}
			return nil, &uploadIdempotencyReplay{
				reportID: reportID, status: status, message: message,
			}, nil
		}
		if !leaseExpires.After(time.Now()) {
			if state == "stored" && reportID != "" {
				const recoveredMessage = "report stored"
				tag, recoverErr := db.Exec(ctx,
					`UPDATE sarif_upload_idempotency i
					 SET state = 'completed', response_status = $3,
					     response_message = $4, updated_at = NOW()
					 WHERE i.org_id = $1 AND i.idempotency_key = $2
					   AND i.state = 'stored' AND i.lease_expires_at <= NOW()
					   AND EXISTS (
					       SELECT 1 FROM sarif_reports r
					       WHERE r.id = i.report_id AND r.org_id = i.org_id
					   )`,
					orgID, key, http.StatusCreated, recoveredMessage,
				)
				if recoverErr != nil {
					return nil, nil, recoverErr
				}
				if tag.RowsAffected() == 1 {
					return nil, &uploadIdempotencyReplay{
						reportID: reportID,
						status:   http.StatusCreated,
						message:  recoveredMessage,
					}, nil
				}
			}
			tag, takeoverErr := db.Exec(ctx,
				`UPDATE sarif_upload_idempotency
				 SET owner_token = $3,
				     lease_expires_at = NOW() + ($4 * INTERVAL '1 millisecond'),
				     prepared_report_id = NULL, report_id = NULL, response_status = NULL,
				     response_message = NULL, updated_at = NOW()
				 WHERE org_id = $1 AND idempotency_key = $2
				   AND state = 'processing' AND lease_expires_at <= NOW()`,
				orgID, key, owner, int64(uploadIdempotencyLease/time.Millisecond),
			)
			if takeoverErr != nil {
				return nil, nil, takeoverErr
			}
			if tag.RowsAffected() == 1 {
				return claim, nil, nil
			}
		}

		timer := time.NewTimer(pollDelay)
		select {
		case <-ctx.Done():
			timer.Stop()
			return nil, nil, ctx.Err()
		case <-timer.C:
			if pollDelay < uploadIdempotencyMaxPollInterval {
				pollDelay *= 2
				if pollDelay > uploadIdempotencyMaxPollInterval {
					pollDelay = uploadIdempotencyMaxPollInterval
				}
			}
		}
	}
}

func validUploadIdempotencyKey(key string) bool {
	if len(key) < 16 || len(key) > 200 {
		return false
	}
	for _, r := range key {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') ||
			(r >= '0' && r <= '9') || strings.ContainsRune("-_.:", r) {
			continue
		}
		return false
	}
	return true
}

func (c *uploadIdempotencyClaim) attach(
	r *http.Request,
	db *pgxpool.Pool,
) (*http.Request, func()) {
	ctx, cancelRequest := context.WithCancel(r.Context())
	ctx = context.WithValue(ctx, handler.UploadIdempotencyOwnerKey(), c.owner)
	stop := make(chan struct{})
	done := make(chan struct{})
	go func() {
		defer close(done)
		ticker := time.NewTicker(uploadIdempotencyHeartbeatInterval)
		defer ticker.Stop()
		for {
			select {
			case <-stop:
				return
			case <-ticker.C:
				hbCtx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
				tag, err := db.Exec(hbCtx,
					`UPDATE sarif_upload_idempotency
					 SET lease_expires_at = NOW() + ($4 * INTERVAL '1 millisecond'),
					     updated_at = NOW()
					 WHERE org_id = $1 AND idempotency_key = $2
					   AND owner_token = $3 AND state IN ('processing', 'stored')`,
					c.orgID, c.key, c.owner, int64(uploadIdempotencyLease/time.Millisecond),
				)
				cancel()
				if err == nil && tag.RowsAffected() == 0 {
					cancelRequest()
					return
				}
			}
		}
	}()
	return r.WithContext(ctx), func() {
		close(stop)
		<-done
		cancelRequest()
	}
}

func (c *uploadIdempotencyClaim) clear(db *pgxpool.Pool) {
	if c == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	_, _ = db.Exec(ctx,
		`DELETE FROM sarif_upload_idempotency
		 WHERE org_id = $1 AND idempotency_key = $2
		   AND owner_token = $3 AND state = 'processing'`,
		c.orgID, c.key, c.owner,
	)
}

func writeUploadReplay(w http.ResponseWriter, replay *uploadIdempotencyReplay) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(replay.status)
	_ = json.NewEncoder(w).Encode(map[string]string{
		"id": replay.reportID, "message": replay.message,
	})
}

func writeUploadConflict(w http.ResponseWriter) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(http.StatusConflict)
	_ = json.NewEncoder(w).Encode(map[string]string{
		"error":   "upload_conflict",
		"message": "The upload identity could not be accepted.",
	})
}

func writeJSONError(w http.ResponseWriter, status int, message string) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]string{"error": message})
}

func writeNoCredits(w http.ResponseWriter, msg string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusPaymentRequired)
	_, _ = w.Write([]byte(`{"error":"no_credits","message":"` + msg + `","upgrade_url":"https://metricguard.io/credits"}`))
}

func validateReservationAtGate(parent context.Context, db *pgxpool.Pool, reservationID, orgID string) (bool, error) {
	if _, err := uuid.Parse(reservationID); err != nil {
		return false, nil
	}
	ctx, cancel := context.WithTimeout(parent, 5*time.Second)
	defer cancel()
	var valid bool
	if err := db.QueryRow(ctx,
		`SELECT EXISTS (
		   SELECT 1 FROM scan_reservations
		   WHERE id = $1 AND org_id = $2
		     AND status = 'pending' AND expires_at > NOW()
		 )`,
		reservationID, orgID,
	).Scan(&valid); err != nil {
		return false, err
	}
	return valid, nil
}

func validateUploadReceiptAtGate(parent context.Context, db *pgxpool.Pool, receiptID, orgID string) (bool, error) {
	if !validUploadReceiptID(receiptID) {
		return false, nil
	}
	ctx, cancel := context.WithTimeout(parent, 5*time.Second)
	defer cancel()

	var valid bool
	if err := db.QueryRow(ctx,
		`SELECT EXISTS (
		   SELECT 1 FROM upload_receipts
		   WHERE id = $1 AND org_id = $2 AND status = 'pending'
		 )`,
		receiptID, orgID,
	).Scan(&valid); err != nil {
		return false, err
	}
	return valid, nil
}

func validUploadReceiptID(receiptID string) bool {
	if len(receiptID) != 68 || !strings.HasPrefix(receiptID, "mgr_") {
		return false
	}
	for _, r := range receiptID[4:] {
		if (r < '0' || r > '9') && (r < 'a' || r > 'f') {
			return false
		}
	}
	return true
}

func hasAvailableCredit(parent context.Context, db *pgxpool.Pool, orgID string) (bool, error) {
	ctx, cancel := context.WithTimeout(parent, 5*time.Second)
	defer cancel()
	var available bool
	if err := db.QueryRow(ctx,
		`SELECT EXISTS (
		   SELECT 1 FROM licenses
		   WHERE org_id = $1 AND active = true AND credits - reserved_credits >= 1
		 )`, orgID,
	).Scan(&available); err != nil {
		return false, err
	}
	return available, nil
}
