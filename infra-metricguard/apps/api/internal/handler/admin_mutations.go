package handler

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
)

// Phase 5 Batch D (P5-ADMIN-010/011/012): founder super-admin MUTATIONS.
//
// Every mutation here is wrapped in the same safety envelope:
//   - AdminGuard (X-Admin-User-ID + X-Admin-Secret) gates the route.
//   - A client-minted action_id is claimed in admin_audit_log (UNIQUE) inside
//     the mutation transaction → exactly-once (double-click / proxy retry is a
//     no-op).
//   - A free-text reason is required (P5-ADMIN-011) and recorded with the
//     before/after safe state (P5-ADMIN-012), in the SAME transaction as the
//     change, so the audit row and the mutation commit or roll back together.

const maxAdminMutationBody = 16 << 10 // 16 KiB

// validateMutationCommon checks the fields every admin mutation requires. Pure
// (no DB) so it is unit-tested directly.
func validateMutationCommon(actionID, reason string) error {
	if strings.TrimSpace(actionID) == "" {
		return errors.New("action_id required")
	}
	// action_id is a client-minted idempotency key (a UUID). Bound its length
	// so it can't be abused as an unbounded write into the unique index.
	if n := len(actionID); n < 8 || n > 100 {
		return errors.New("action_id must be 8-100 characters")
	}
	if strings.TrimSpace(reason) == "" {
		return errors.New("reason required")
	}
	if len(reason) > 1000 {
		return errors.New("reason must be <= 1000 characters")
	}
	return nil
}

// claimAdminAction inserts the audit row using action_id as the idempotency
// key. Returns claimed=false (no error) when the action_id was already used —
// the caller treats that as an idempotent no-op and rolls the transaction back.
func claimAdminAction(ctx context.Context, tx pgx.Tx, actionID, actor, orgID, action, reason string, before, after []byte) (bool, error) {
	var id string
	err := tx.QueryRow(ctx, `
		INSERT INTO admin_audit_log
			(action_id, actor_user_id, org_id, action, reason, before_state, after_state)
		VALUES ($1, $2, $3, $4, $5, $6, $7)
		ON CONFLICT (action_id) DO NOTHING
		RETURNING id`,
		actionID, actor, orgID, action, reason, before, after,
	).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	return true, nil
}

func jsonState(v map[string]any) []byte {
	b, _ := json.Marshal(v)
	return b
}

// --- Disable / re-enable an org (P5-ADMIN-010) ---

type setActiveRequest struct {
	ActionID string `json:"action_id"`
	Reason   string `json:"reason"`
	Active   bool   `json:"active"`
}

// SetOrgActive flips licenses.active. active=false immediately downgrades the
// org everywhere (validate/tier/credits gates all require active=true).
//
// POST /api/v1/admin/orgs/{org_id}/set-active  {action_id, reason, active}
func (h *AdminHandler) SetOrgActive(w http.ResponseWriter, r *http.Request) {
	orgID := chi.URLParam(r, "org_id")
	if orgID == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "org_id required"})
		return
	}
	var req setActiveRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxAdminMutationBody)).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid payload"})
		return
	}
	if err := validateMutationCommon(req.ActionID, req.Reason); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	actor := r.Header.Get("X-Admin-User-ID")

	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()

	tx, err := h.db.Begin(ctx)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}
	defer tx.Rollback(ctx)

	var curActive bool
	err = tx.QueryRow(ctx, `SELECT active FROM licenses WHERE org_id = $1 FOR UPDATE`, orgID).Scan(&curActive)
	if errors.Is(err, pgx.ErrNoRows) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "org not found"})
		return
	}
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}

	before := jsonState(map[string]any{"active": curActive})
	after := jsonState(map[string]any{"active": req.Active})
	claimed, err := claimAdminAction(ctx, tx, req.ActionID, actor, orgID, "org.set_active", req.Reason, before, after)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}
	if !claimed {
		// Idempotent replay: this action_id already applied. Roll back (no
		// change) and report success without re-applying.
		writeJSON(w, http.StatusOK, map[string]any{"applied": false, "already_applied": true, "active": curActive})
		return
	}

	if _, err := tx.Exec(ctx, `UPDATE licenses SET active = $1 WHERE org_id = $2`, req.Active, orgID); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}
	if err := tx.Commit(ctx); err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "commit failed"})
		return
	}
	h.log.Info("admin mutation applied", "action", "org.set_active", "org_id", orgID, "active", req.Active)
	writeJSON(w, http.StatusOK, map[string]any{"applied": true, "active": req.Active})
}

// --- Audit log read (P5-ADMIN-012) ---

type adminAuditRow struct {
	ID        string          `json:"id"`
	ActionID  string          `json:"action_id"`
	Actor     string          `json:"actor_user_id"`
	OrgID     string          `json:"org_id"`
	Action    string          `json:"action"`
	Reason    string          `json:"reason"`
	Before    json.RawMessage `json:"before_state"`
	After     json.RawMessage `json:"after_state"`
	CreatedAt time.Time       `json:"created_at"`
}

// AuditLog returns the admin mutation audit trail, optionally scoped to one org.
//
// GET /api/v1/admin/audit-log?org_id=&limit=
func (h *AdminHandler) AuditLog(w http.ResponseWriter, r *http.Request) {
	orgID := r.URL.Query().Get("org_id")
	limit := 50
	if v := r.URL.Query().Get("limit"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 && n <= 200 {
			limit = n
		}
	}

	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()

	const cols = `id, action_id, actor_user_id, org_id, action, reason, before_state, after_state, created_at`
	var (
		rows pgx.Rows
		err  error
	)
	if orgID != "" {
		rows, err = h.db.Query(ctx,
			`SELECT `+cols+` FROM admin_audit_log WHERE org_id = $1 ORDER BY created_at DESC LIMIT $2`,
			orgID, limit)
	} else {
		rows, err = h.db.Query(ctx,
			`SELECT `+cols+` FROM admin_audit_log ORDER BY created_at DESC LIMIT $1`,
			limit)
	}
	if err != nil {
		// Table may be absent on a fresh staging that hasn't run migration 032.
		h.log.Warn("admin: audit-log query (table missing?)", "error", err)
		writeJSON(w, http.StatusOK, []adminAuditRow{})
		return
	}
	defer rows.Close()

	out := []adminAuditRow{}
	for rows.Next() {
		var a adminAuditRow
		if err := rows.Scan(&a.ID, &a.ActionID, &a.Actor, &a.OrgID, &a.Action, &a.Reason, &a.Before, &a.After, &a.CreatedAt); err != nil {
			continue
		}
		out = append(out, a)
	}
	if err := rows.Err(); err != nil {
		h.log.Error("admin: audit-log iteration", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "db error"})
		return
	}
	writeJSON(w, http.StatusOK, out)
}
