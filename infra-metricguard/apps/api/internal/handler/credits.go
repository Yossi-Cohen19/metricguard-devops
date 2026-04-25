package handler

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

// CreditsHandler manages the per-scan credit wallet.
type CreditsHandler struct {
	db  *pgxpool.Pool
	log *slog.Logger
}

// NewCreditsHandler creates a new CreditsHandler.
func NewCreditsHandler(db *pgxpool.Pool, log *slog.Logger) *CreditsHandler {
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
