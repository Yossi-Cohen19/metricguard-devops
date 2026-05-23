package handler

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"time"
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
			"message": "Buy credits at https://dashboard.metricguard.io/credits",
		})
		return
	}

	// Increment reserved_credits
	_, err = tx.Exec(ctx,
		`UPDATE licenses SET reserved_credits = reserved_credits + 1 WHERE org_id = $1`,
		orgID,
	)
	if err != nil {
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
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}

	if err := tx.Commit(ctx); err != nil {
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
			// Commit the (no-op) tx so the connection is returned cleanly.
			if err := tx.Commit(ctx); err != nil {
				writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
				return
			}
			h.log.Info("credit complete idempotent (already completed)", "org_id", orgID, "reservation_id", req.ReservationID)
			writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
			return
		}
		writeJSON(w, http.StatusConflict, map[string]string{
			"error": "reservation not found or already used",
		})
		return
	}

	// Deduct 1 credit and release the reservation hold
	_, err = tx.Exec(ctx,
		`UPDATE licenses
		 SET credits = credits - 1, reserved_credits = reserved_credits - 1
		 WHERE org_id = $1`,
		orgID,
	)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}

	if err := tx.Commit(ctx); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}

	h.log.Info("credit deducted", "org_id", orgID, "reservation_id", req.ReservationID)
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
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
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}

	if err := tx.Commit(ctx); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}

	h.log.Info("credit reservation released", "org_id", orgID, "reservation_id", req.ReservationID)
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}
