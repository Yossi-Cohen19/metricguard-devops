package handler

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5"
)

// creditsBodyMaxBytes caps the credits-wallet POST bodies (complete,
// release). The payload is a single reservation_id UUID; 4 KiB is far
// above any real body and bounds the authenticated JSON endpoint. (G1)
const creditsBodyMaxBytes = 4 << 10

// CreditsHandler manages the per-scan credit wallet.
type CreditsHandler struct {
	db  DB
	log *slog.Logger
}

// NewCreditsHandler creates a new CreditsHandler.
func NewCreditsHandler(db DB, log *slog.Logger) *CreditsHandler {
	return &CreditsHandler{db: db, log: log}
}

// ledgerReservation mirrors the frontend LedgerReservation shape at
// src/lib/credits/ledger.ts. scan_reservations has no repository / branch /
// credits columns today (audit batch rank=3 follow-up) so we default to
// empty strings and credits=1 (Reserve/Complete are 1-credit ops).
type ledgerReservation struct {
	ID        string `json:"id"`
	Repo      string `json:"repo"`
	Branch    string `json:"branch"`
	Credits   int    `json:"credits"`
	CreatedAt string `json:"created_at"`
	ExpiresAt string `json:"expires_at"`
	State     string `json:"state"` // 'active' | 'consumed' | 'expired'
}

type ledgerPurchase struct {
	Credits               int     `json:"credits"`
	AmountUSD             float64 `json:"amount_usd"`
	StripeCheckoutSession string  `json:"stripe_checkout_session"`
	CreatedAt             string  `json:"created_at"`
}

type ledgerCoupon struct {
	Code       string `json:"code"`
	Credits    int    `json:"credits"`
	RedeemedAt string `json:"redeemed_at"`
}

type ledgerResponse struct {
	Purchases    []ledgerPurchase    `json:"purchases"`
	Coupons      []ledgerCoupon      `json:"coupons"`
	Reservations []ledgerReservation `json:"reservations"`
	BalanceNow   int                 `json:"balanceNow"`
}

// Reservations returns the active (pending + not yet expired) credit holds
// for the authenticated org. The Credits page renders these as "outstanding
// holds" in the wallet ledger. GET /api/v1/credits/reservations.
//
// Audit batch rank=3. Today scan_reservations carries no repository /
// branch / credits columns, so the response defaults those to empty strings
// and credits=1 (every Reserve / Complete cycle is a single-credit op).
func (h *CreditsHandler) Reservations(w http.ResponseWriter, r *http.Request) {
	orgID, _ := r.Context().Value(orgIDKey).(string)
	if orgID == "" {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "org context required"})
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()

	rows, err := h.db.Query(ctx,
		`SELECT id, status, created_at, expires_at
		 FROM scan_reservations
		 WHERE org_id = $1 AND status = 'pending' AND expires_at > NOW()
		 ORDER BY created_at DESC`,
		orgID,
	)
	if err != nil {
		h.log.Error("credits Reservations: query failed", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "query failed"})
		return
	}
	defer rows.Close()

	out := make([]ledgerReservation, 0)
	for rows.Next() {
		var id, status string
		var createdAt, expiresAt time.Time
		if err := rows.Scan(&id, &status, &createdAt, &expiresAt); err != nil {
			h.log.Error("credits Reservations: scan failed", "error", err, "org_id", orgID)
			continue
		}
		out = append(out, ledgerReservation{
			ID:        id,
			Repo:      "",
			Branch:    "",
			Credits:   1,
			CreatedAt: createdAt.UTC().Format(time.RFC3339),
			ExpiresAt: expiresAt.UTC().Format(time.RFC3339),
			State:     "active",
		})
	}
	if err := rows.Err(); err != nil {
		h.log.Error("credits Reservations: rows iter", "error", err, "org_id", orgID)
	}

	writeJSON(w, http.StatusOK, out)
}

// Ledger aggregates purchases, coupon redemptions, reservations, and the
// current balance into the shape the Credits page's LedgerInput consumer
// expects. All four reads happen on the same transaction so the response is a
// point-in-time snapshot. GET
// /api/v1/credits/ledger.
//
// Audit batch rank=3.
func (h *CreditsHandler) Ledger(w http.ResponseWriter, r *http.Request) {
	orgID, _ := r.Context().Value(orgIDKey).(string)
	if orgID == "" {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "org context required"})
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()

	resp := ledgerResponse{
		Purchases:    make([]ledgerPurchase, 0),
		Coupons:      make([]ledgerCoupon, 0),
		Reservations: make([]ledgerReservation, 0),
	}

	tx, err := h.db.Begin(ctx)
	if err != nil {
		h.log.Error("credits Ledger: begin tx", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "query failed"})
		return
	}
	defer tx.Rollback(ctx)

	// Purchases — credit_purchases rows in created-at descending order.
	purchaseRows, err := tx.Query(ctx,
		`SELECT credits, amount_cents, COALESCE(stripe_checkout_session, ''), created_at
		 FROM credit_purchases WHERE org_id = $1 ORDER BY created_at DESC`,
		orgID,
	)
	if err != nil {
		h.log.Error("credits Ledger: purchases query", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "query failed"})
		return
	}
	for purchaseRows.Next() {
		var credits, amountCents int
		var session string
		var createdAt time.Time
		if err := purchaseRows.Scan(&credits, &amountCents, &session, &createdAt); err != nil {
			h.log.Error("credits Ledger: purchases scan", "error", err)
			continue
		}
		resp.Purchases = append(resp.Purchases, ledgerPurchase{
			Credits:               credits,
			AmountUSD:             float64(amountCents) / 100,
			StripeCheckoutSession: session,
			CreatedAt:             createdAt.UTC().Format(time.RFC3339),
		})
	}
	if err := purchaseRows.Err(); err != nil {
		purchaseRows.Close()
		h.log.Error("credits Ledger: purchases rows", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "query failed"})
		return
	}
	purchaseRows.Close()

	// Coupons.
	couponRows, err := tx.Query(ctx,
		`SELECT coupon_code, credits_granted, redeemed_at
		 FROM coupon_redemptions WHERE org_id = $1 ORDER BY redeemed_at DESC`,
		orgID,
	)
	if err != nil {
		h.log.Error("credits Ledger: coupons query", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "query failed"})
		return
	}
	for couponRows.Next() {
		var code string
		var credits int
		var redeemedAt time.Time
		if err := couponRows.Scan(&code, &credits, &redeemedAt); err != nil {
			h.log.Error("credits Ledger: coupons scan", "error", err)
			continue
		}
		resp.Coupons = append(resp.Coupons, ledgerCoupon{
			Code:       code,
			Credits:    credits,
			RedeemedAt: redeemedAt.UTC().Format(time.RFC3339),
		})
	}
	if err := couponRows.Err(); err != nil {
		couponRows.Close()
		h.log.Error("credits Ledger: coupons rows", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "query failed"})
		return
	}
	couponRows.Close()

	// Reservations — all states. The frontend uses the 'state' field to
	// distinguish a still-held hold from a consumed/expired one.
	resvRows, err := tx.Query(ctx,
		`SELECT id, status, created_at, expires_at FROM scan_reservations
		 WHERE org_id = $1 ORDER BY created_at DESC`,
		orgID,
	)
	if err != nil {
		h.log.Error("credits Ledger: reservations query", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "query failed"})
		return
	}
	for resvRows.Next() {
		var id, status string
		var createdAt, expiresAt time.Time
		if err := resvRows.Scan(&id, &status, &createdAt, &expiresAt); err != nil {
			h.log.Error("credits Ledger: reservations scan", "error", err)
			continue
		}
		state := "active"
		switch status {
		case "completed":
			state = "consumed"
		case "expired":
			state = "expired"
		}
		resp.Reservations = append(resp.Reservations, ledgerReservation{
			ID:        id,
			Repo:      "",
			Branch:    "",
			Credits:   1,
			CreatedAt: createdAt.UTC().Format(time.RFC3339),
			ExpiresAt: expiresAt.UTC().Format(time.RFC3339),
			State:     state,
		})
	}
	if err := resvRows.Err(); err != nil {
		resvRows.Close()
		h.log.Error("credits Ledger: reservations rows", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "query failed"})
		return
	}
	resvRows.Close()

	// balanceNow — current credits column (already deducted on Complete,
	// matching the unifyLedger() running-balance derivation).
	var balanceNow int
	if err := tx.QueryRow(ctx,
		`SELECT credits FROM licenses WHERE org_id = $1 AND active = true`,
		orgID,
	).Scan(&balanceNow); err != nil {
		h.log.Error("credits Ledger: balance query", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "query failed"})
		return
	}
	resp.BalanceNow = balanceNow
	if err := tx.Commit(ctx); err != nil {
		h.log.Error("credits Ledger: commit", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "query failed"})
		return
	}

	writeJSON(w, http.StatusOK, resp)
}

// Balance returns the org's current credit wallet state.
// GET /api/v1/credits/balance
func (h *CreditsHandler) Balance(w http.ResponseWriter, r *http.Request) {
	orgID, _ := r.Context().Value(orgIDKey).(string)
	if orgID == "" {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "org context required"})
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()

	var credits, reserved int
	err := h.db.QueryRow(ctx,
		`SELECT credits, reserved_credits FROM licenses WHERE org_id = $1 AND active = true`,
		orgID,
	).Scan(&credits, &reserved)
	if err != nil {
		h.log.Error("failed to fetch credit balance", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to fetch balance"})
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"credits":   credits,
		"reserved":  reserved,
		"available": credits - reserved,
	})
}

// Reserve soft-holds 1 credit before a scan starts.
// POST /api/v1/credits/reserve
// Returns: {"reservation_id": "uuid"} or 402 if insufficient credits.
func (h *CreditsHandler) Reserve(w http.ResponseWriter, r *http.Request) {
	orgID, _ := r.Context().Value(orgIDKey).(string)
	if orgID == "" {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "org context required"})
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()

	tx, err := h.db.Begin(ctx)
	if err != nil {
		h.log.Error("credits Reserve: begin tx", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}
	defer tx.Rollback(ctx)

	// Check available credits (credits - reserved_credits >= 1), lock the row
	var credits, reserved int
	err = tx.QueryRow(ctx,
		`SELECT credits, reserved_credits FROM licenses
		 WHERE org_id = $1 AND active = true FOR UPDATE`,
		orgID,
	).Scan(&credits, &reserved)
	if err != nil {
		h.log.Error("failed to lock license row", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}

	if credits-reserved < 1 {
		writeJSON(w, http.StatusPaymentRequired, map[string]string{
			"error":   "insufficient credits",
			"reason":  "no_credits",
			"message": "Buy credits at https://metricguard.io/credits",
		})
		return
	}

	// Increment reserved_credits
	_, err = tx.Exec(ctx,
		`UPDATE licenses SET reserved_credits = reserved_credits + 1 WHERE org_id = $1`,
		orgID,
	)
	if err != nil {
		h.log.Error("credits Reserve: increment reserved", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}

	// Insert reservation row
	var reservationID string
	err = tx.QueryRow(ctx,
		`INSERT INTO scan_reservations (org_id) VALUES ($1) RETURNING id`,
		orgID,
	).Scan(&reservationID)
	if err != nil {
		h.log.Error("credits Reserve: create reservation", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}

	if err := tx.Commit(ctx); err != nil {
		h.log.Error("credits Reserve: commit", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}

	h.log.Info("credit reserved", "org_id", orgID, "reservation_id", reservationID)
	writeJSON(w, http.StatusOK, map[string]string{"reservation_id": reservationID})
}

// Complete finalizes a scan reservation and deducts 1 credit.
// POST /api/v1/credits/complete
// Body: {"reservation_id": "uuid"}
func (h *CreditsHandler) Complete(w http.ResponseWriter, r *http.Request) {
	orgID, _ := r.Context().Value(orgIDKey).(string)
	if orgID == "" {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "org context required"})
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, creditsBodyMaxBytes)
	var req struct {
		ReservationID string `json:"reservation_id"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.ReservationID == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "reservation_id required"})
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()

	tx, err := h.db.Begin(ctx)
	if err != nil {
		h.log.Error("credits Complete: begin tx", "error", err, "org_id", orgID, "reservation_id", req.ReservationID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}
	defer tx.Rollback(ctx)

	// Mark reservation completed — verifies it belongs to this org and is still pending
	tag, err := tx.Exec(ctx,
		`UPDATE scan_reservations
		 SET status = 'completed', completed_at = NOW()
		 WHERE id = $1 AND org_id = $2 AND status = 'pending'`,
		req.ReservationID, orgID,
	)
	if err != nil {
		h.log.Error("credits Complete: update status", "error", err, "org_id", orgID, "reservation_id", req.ReservationID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}
	if tag.RowsAffected() == 0 {
		// Zero rows means the reservation was not pending. Disambiguate the
		// genuine idempotent retry (a prior delivery already completed it)
		// from a real miss (not found / wrong org). The CLI retries
		// `complete` on a network blip after the server already committed;
		// returning 409 there mis-classifies a succeeded transaction as a
		// failure and triggers a spurious dispute sidecar (E1 Issue 1). An
		// already-`completed` row for THIS org is an idempotent success.
		var status string
		serr := tx.QueryRow(ctx,
			`SELECT status FROM scan_reservations WHERE id = $1 AND org_id = $2`,
			req.ReservationID, orgID,
		).Scan(&status)
		if serr == nil && status == "completed" {
			// Idempotent: the credit was already deducted on the first call.
			uploadReceipt, err := ensureUploadReceipt(ctx, tx, orgID, req.ReservationID)
			if err != nil {
				h.log.Error("credits Complete: idempotent receipt", "error", err, "org_id", orgID, "reservation_id", req.ReservationID)
				writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
				return
			}
			// Commit the (no-op) tx so the connection is returned cleanly.
			if err := tx.Commit(ctx); err != nil {
				h.log.Error("credits Complete: idempotent commit", "error", err, "org_id", orgID, "reservation_id", req.ReservationID)
				writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
				return
			}
			h.log.Info("credit complete idempotent (already completed)", "org_id", orgID, "reservation_id", req.ReservationID)
			writeJSON(w, http.StatusOK, map[string]any{"ok": true, "upload_receipt": uploadReceipt})
			return
		}
		writeJSON(w, http.StatusConflict, map[string]string{
			"error": "reservation not found or already used",
		})
		return
	}

	// Deduct 1 credit and release the reservation hold. Floor reserved_credits
	// with GREATEST(0, …) so a stray Complete on a reservation whose hold was
	// already released (e.g. expiry sweep raced with the CLI) does not violate
	// the CHECK (reserved_credits >= 0) and 500 the request. credits stays
	// unfloored — its DB CHECK is a real safety net for spend accounting and
	// going negative there means we already mis-billed the customer. Matches
	// the Release/RequireCreditOrPro/sarif refund floor (rank=36 follow-up).
	_, err = tx.Exec(ctx,
		`UPDATE licenses
		 SET credits = credits - 1,
		     reserved_credits = GREATEST(0, reserved_credits - 1)
		 WHERE org_id = $1`,
		orgID,
	)
	if err != nil {
		h.log.Error("credits Complete: deduct credits", "error", err, "org_id", orgID, "reservation_id", req.ReservationID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}

	uploadReceipt, err := ensureUploadReceipt(ctx, tx, orgID, req.ReservationID)
	if err != nil {
		h.log.Error("credits Complete: create receipt", "error", err, "org_id", orgID, "reservation_id", req.ReservationID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}

	if err := tx.Commit(ctx); err != nil {
		h.log.Error("credits Complete: commit", "error", err, "org_id", orgID, "reservation_id", req.ReservationID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}

	h.log.Info("credit deducted", "org_id", orgID, "reservation_id", req.ReservationID)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "upload_receipt": uploadReceipt})
}

func ensureUploadReceipt(ctx context.Context, tx pgx.Tx, orgID, reservationID string) (string, error) {
	var receipt string
	err := tx.QueryRow(ctx,
		`INSERT INTO upload_receipts (org_id, reservation_id)
		 VALUES ($1, $2)
		 ON CONFLICT (reservation_id)
		 DO UPDATE SET org_id = upload_receipts.org_id
		 RETURNING id`,
		orgID, reservationID,
	).Scan(&receipt)
	return receipt, err
}

// Release returns a reserved-but-unused scan credit to the wallet. The CLI
// calls this when a scan is aborted (crash / Ctrl-C) after reserving a
// credit but before completing it — so the hold is freed sub-second instead
// of waiting up to an hour for the expiry sweep (E1 Issue 3).
// POST /api/v1/credits/release
// Body: {"reservation_id": "uuid"}
//
// The reservation is flipped to 'expired' (the scan_reservations CHECK only
// allows pending/completed/expired — same terminal state the 1-hour expiry
// sweep and the SARIF-upload-failure path use) and the hold is decremented.
// The WHERE … AND status='pending' clause makes a double-release idempotent:
// a second call (or a race with the expiry sweep) finds 0 pending rows.
func (h *CreditsHandler) Release(w http.ResponseWriter, r *http.Request) {
	orgID, _ := r.Context().Value(orgIDKey).(string)
	if orgID == "" {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "org context required"})
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, creditsBodyMaxBytes)
	var req struct {
		ReservationID string `json:"reservation_id"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.ReservationID == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "reservation_id required"})
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()

	tx, err := h.db.Begin(ctx)
	if err != nil {
		h.log.Error("credits Release: begin tx", "error", err, "org_id", orgID, "reservation_id", req.ReservationID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}
	defer tx.Rollback(ctx)

	// Flip the reservation to expired — verifies it belongs to this org and
	// is still pending (so a release after complete/expire is a no-op).
	tag, err := tx.Exec(ctx,
		`UPDATE scan_reservations
		 SET status = 'expired'
		 WHERE id = $1 AND org_id = $2 AND status = 'pending'`,
		req.ReservationID, orgID,
	)
	if err != nil {
		h.log.Error("credits Release: update status", "error", err, "org_id", orgID, "reservation_id", req.ReservationID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}
	if tag.RowsAffected() == 0 {
		// Already completed / expired / not this org's — nothing to release.
		writeJSON(w, http.StatusConflict, map[string]string{
			"error": "reservation not found or already used",
		})
		return
	}

	// Release the hold (floored at 0 so a drifted counter cannot go negative).
	if _, err := tx.Exec(ctx,
		`UPDATE licenses
		 SET reserved_credits = GREATEST(0, reserved_credits - 1)
		 WHERE org_id = $1`,
		orgID,
	); err != nil {
		h.log.Error("credits Release: release hold", "error", err, "org_id", orgID, "reservation_id", req.ReservationID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}

	if err := tx.Commit(ctx); err != nil {
		h.log.Error("credits Release: commit", "error", err, "org_id", orgID, "reservation_id", req.ReservationID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}

	h.log.Info("credit reservation released", "org_id", orgID, "reservation_id", req.ReservationID)
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}
