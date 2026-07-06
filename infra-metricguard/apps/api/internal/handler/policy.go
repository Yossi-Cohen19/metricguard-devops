package handler

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"

	"github.com/metricguard/api/internal/model"
)

// policyUploadMaxBytes caps the POST /api/v1/policies/results body at
// 1 MiB. A policy result is a report_id plus a bounded set of rule
// outcomes; 1 MiB is well above any real evaluation and bounds the
// authenticated JSON endpoint. (G1)
const policyUploadMaxBytes = 1 << 20
const policyClearMaxBytes = 4 << 10

// PolicyHandler serves policy evaluation results.
type PolicyHandler struct {
	db                 DB
	log                *slog.Logger
	internalProxyToken string
}

// NewPolicyHandler creates a new PolicyHandler.
func NewPolicyHandler(db DB, log *slog.Logger, internalProxyToken ...string) *PolicyHandler {
	token := ""
	if len(internalProxyToken) > 0 {
		token = strings.TrimSpace(internalProxyToken[0])
	}
	return &PolicyHandler{db: db, log: log, internalProxyToken: token}
}

func (h *PolicyHandler) requireDashboardMutationProxy(w http.ResponseWriter, r *http.Request) bool {
	if h.internalProxyToken == "" {
		return true
	}
	provided := strings.TrimSpace(r.Header.Get("X-Internal-Provision-Token"))
	if subtle.ConstantTimeCompare([]byte(provided), []byte(h.internalProxyToken)) != 1 {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "forbidden"})
		return false
	}
	return true
}

// Results returns policy evaluation history for the authenticated org.
// GET /api/v1/policies/results
func (h *PolicyHandler) Results(w http.ResponseWriter, r *http.Request) {
	orgID, _ := r.Context().Value(orgIDKey).(string)
	if orgID == "" {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "org context required"})
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()

	// rank=42: LEFT JOIN policy_bodies so the dashboard's policy-history list
	// can render the policy YAML inline without a per-row GetBody round-trip.
	// LEFT (not INNER) because the CLI may upload a policy_result without the
	// policy_body — the existing Upload path writes the body best-effort and
	// can also fail-silent on the policy_bodies insert; an INNER JOIN would
	// drop those policy_results from the list entirely. NULL bodies serialize
	// out via the omitempty *string. Scoped on pb.org_id = pr.org_id so a
	// hash collision across tenants stays isolated.
	rows, err := h.db.Query(ctx, `
		SELECT pr.id, pr.report_id, pr.org_id, pr.policy_hash, pr.passed, pr.violations, pr.evaluated_at,
		       sr.repository,
		       pb.body
		FROM policy_results pr
		JOIN sarif_reports sr ON sr.id = pr.report_id
		LEFT JOIN policy_bodies pb ON pb.policy_hash = pr.policy_hash AND pb.org_id = pr.org_id
		WHERE pr.org_id = $1
		ORDER BY pr.evaluated_at DESC
		LIMIT 50`,
		orgID,
	)
	if err != nil {
		h.log.Error("failed to query policy results", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "query failed"})
		return
	}
	defer rows.Close()

	type PolicyResultWithRepo struct {
		model.PolicyResult
		Repository string  `json:"repository"`
		PolicyBody *string `json:"policy_body,omitempty"`
	}

	var results []PolicyResultWithRepo
	for rows.Next() {
		var r PolicyResultWithRepo
		if err := rows.Scan(&r.ID, &r.ReportID, &r.OrgID, &r.PolicyHash, &r.Passed,
			&r.Violations, &r.EvaluatedAt, &r.Repository, &r.PolicyBody); err != nil {
			continue
		}
		results = append(results, r)
	}
	if err := rows.Err(); err != nil {
		h.log.Error("rows iteration error in policy Results", "error", err)
	}

	if results == nil {
		results = []PolicyResultWithRepo{}
	}

	writeJSON(w, http.StatusOK, results)
}

// Upload stores a policy evaluation result, attached to a previously uploaded
// SARIF report. The CLI calls this after `--policy` evaluation.
// POST /api/v1/policies/results
func (h *PolicyHandler) Upload(w http.ResponseWriter, r *http.Request) {
	orgID, _ := r.Context().Value(orgIDKey).(string)
	if orgID == "" {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "org context required"})
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, policyUploadMaxBytes)
	var req model.PolicyUploadRequest
	if err := decodeJSON(r, &req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid request body or body too large"})
		return
	}
	if req.ReportID == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "report_id required (upload SARIF first)"})
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()

	var reportOrg string
	err := h.db.QueryRow(ctx,
		`SELECT org_id FROM sarif_reports WHERE id = $1`, req.ReportID,
	).Scan(&reportOrg)
	if errors.Is(err, pgx.ErrNoRows) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "report not found"})
		return
	}
	if err != nil {
		// G1-21 (rank=43): don't mask infra failures as 404. A transient DB
		// blip would otherwise look identical to a legitimate "wrong report
		// id" to the CLI's caller, sending ops down the wrong path.
		h.log.Error("policy upload: report lookup failed", "error", err, "report_id", req.ReportID, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "query failed"})
		return
	}
	if reportOrg != orgID {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "report belongs to a different org"})
		return
	}

	violationsJSON, err := json.Marshal(req.Violations)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid violations payload"})
		return
	}
	if req.PolicyBody != "" {
		sum := sha256.Sum256([]byte(req.PolicyBody))
		computedPolicyHash := hex.EncodeToString(sum[:])
		if req.PolicyHash == "" {
			req.PolicyHash = computedPolicyHash
		} else if !strings.EqualFold(req.PolicyHash, computedPolicyHash) {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "policy_hash does not match policy_body"})
			return
		}
	}

	var id string
	err = h.db.QueryRow(ctx, `
		INSERT INTO policy_results (report_id, org_id, policy_hash, passed, violations)
		VALUES ($1, $2, $3, $4, $5)
		RETURNING id`,
		req.ReportID, orgID, req.PolicyHash, req.Passed, violationsJSON,
	).Scan(&id)
	if err != nil {
		h.log.Error("failed to store policy result", "error", err, "report_id", req.ReportID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "failed to store policy result"})
		return
	}

	// Persist the raw YAML body so the dashboard PolicySourcePanel can
	// render it inline (Spec 2 §6.2(d), Plan Inc 4 Task 4.7). Content-
	// addressed by policy_hash + scoped per-org so a starter policy that
	// collides on hash across tenants stays isolated. ON CONFLICT bumps
	// last_seen_at and leaves first_seen_at + body untouched (the hash
	// already implies the body never changes).
	//
	// When the CLI does not send policy_body (today's default), this is a
	// no-op and existing uploads remain byte-identical.
	if req.PolicyBody != "" && req.PolicyHash != "" {
		if _, err := h.db.Exec(ctx, `
			INSERT INTO policy_bodies (policy_hash, org_id, body)
			VALUES ($1, $2, $3)
			ON CONFLICT (policy_hash, org_id)
			DO UPDATE SET last_seen_at = NOW()`,
			req.PolicyHash, orgID, req.PolicyBody,
		); err != nil {
			// Persistence of the YAML body is best-effort — the policy_results
			// row already committed, and the dashboard falls back to a hash-
			// only display when the body is absent. Log and continue.
			h.log.Error("failed to store policy body", "error", err,
				"policy_hash", req.PolicyHash, "org_id", orgID)
		}
	}

	h.log.Info("policy result stored",
		"id", id, "org_id", orgID, "report_id", req.ReportID,
		"passed", req.Passed, "violations", len(req.Violations))

	writeJSON(w, http.StatusCreated, map[string]any{
		"id":         id,
		"passed":     req.Passed,
		"violations": len(req.Violations),
	})
}

type policyHistoryClearRequest struct {
	Mode          string `json:"mode"`
	OlderThanDays int    `json:"older_than_days,omitempty"`
}

func normalizePolicyHistoryClearRequest(req policyHistoryClearRequest) (mode string, olderThanDays int, reason string, err error) {
	switch strings.TrimSpace(req.Mode) {
	case "all":
		return "all", 0, "cleared all policy evaluation history", nil
	case "older_than":
		if req.OlderThanDays != 30 && req.OlderThanDays != 90 {
			return "", 0, "", errors.New("older_than_days must be 30 or 90")
		}
		return "older_than", req.OlderThanDays,
			"cleared policy evaluation history older than " + strconv.Itoa(req.OlderThanDays) + " days", nil
	default:
		return "", 0, "", errors.New("mode must be all or older_than")
	}
}

// ClearHistory deletes policy evaluation history for the authenticated org.
// DELETE /api/v1/policies/results
//
// This is a dashboard-admin mutation: the browser must go through the Next.js
// proxy, which checks Clerk org-admin permission and attaches the internal
// mutation token. The database operation is scoped by the org license context
// and deletes policy_results rows only; findings, SARIF reports, and
// policy_bodies remain untouched.
func (h *PolicyHandler) ClearHistory(w http.ResponseWriter, r *http.Request) {
	orgID, _ := r.Context().Value(orgIDKey).(string)
	if orgID == "" {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "org context required"})
		return
	}
	if !h.requireDashboardMutationProxy(w, r) {
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, policyClearMaxBytes)
	var req policyHistoryClearRequest
	if err := decodeJSON(r, &req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid request body or body too large"})
		return
	}
	mode, olderThanDays, reason, err := normalizePolicyHistoryClearRequest(req)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}

	actor := strings.TrimSpace(r.Header.Get("X-MG-Actor-User-ID"))
	if actor == "" {
		actor = "dashboard"
	}
	if len(actor) > 200 {
		actor = actor[:200]
	}

	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()

	tx, err := h.db.Begin(ctx)
	if err != nil {
		h.log.Error("policy history clear: begin tx", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "clear failed"})
		return
	}
	defer tx.Rollback(ctx)

	var totalBefore int
	if err := tx.QueryRow(ctx,
		`SELECT COUNT(*) FROM policy_results WHERE org_id = $1`,
		orgID,
	).Scan(&totalBefore); err != nil {
		h.log.Error("policy history clear: count before", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "clear failed"})
		return
	}

	var deleted int
	if mode == "all" {
		err = tx.QueryRow(ctx, `
			WITH deleted AS (
				DELETE FROM policy_results
				 WHERE org_id = $1
				RETURNING id
			)
			SELECT COUNT(*) FROM deleted`,
			orgID,
		).Scan(&deleted)
	} else {
		err = tx.QueryRow(ctx, `
			WITH deleted AS (
				DELETE FROM policy_results
				 WHERE org_id = $1
				   AND evaluated_at < NOW() - ($2::int * INTERVAL '1 day')
				RETURNING id
			)
			SELECT COUNT(*) FROM deleted`,
			orgID, olderThanDays,
		).Scan(&deleted)
	}
	if err != nil {
		h.log.Error("policy history clear: delete", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "clear failed"})
		return
	}

	var remaining int
	if err := tx.QueryRow(ctx,
		`SELECT COUNT(*) FROM policy_results WHERE org_id = $1`,
		orgID,
	).Scan(&remaining); err != nil {
		h.log.Error("policy history clear: count remaining", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "clear failed"})
		return
	}

	beforeState := jsonState(map[string]any{
		"policy_results":  totalBefore,
		"mode":            mode,
		"older_than_days": olderThanDays,
	})
	afterState := jsonState(map[string]any{
		"policy_results":  remaining,
		"deleted":         deleted,
		"mode":            mode,
		"older_than_days": olderThanDays,
	})

	if _, err := tx.Exec(ctx,
		`INSERT INTO admin_audit_log
			(action_id, actor_user_id, org_id, action, reason, before_state, after_state)
		 VALUES (gen_random_uuid()::text, $1, $2, 'policy.history.clear', $3, $4, $5)`,
		actor, orgID, reason, beforeState, afterState,
	); err != nil {
		h.log.Error("policy history clear: audit insert failed", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "clear failed"})
		return
	}

	if err := tx.Commit(ctx); err != nil {
		h.log.Error("policy history clear: commit failed", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "clear failed"})
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"deleted":         deleted,
		"remaining":       remaining,
		"mode":            mode,
		"older_than_days": olderThanDays,
	})
}

// GetBody returns the raw YAML body for a previously uploaded policy
// hash, scoped to the authenticated org. The dashboard PolicySourcePanel
// (Spec 2 §6.2(d), Plan Inc 4 Task 4.7) calls this to render the active
// policy inline.
//
// GET /api/v1/policies/bodies/{policy_hash}
//
// Returns 200 {policy_hash, body} on hit, 404 when this org has never
// uploaded that hash (including the common case where the CLI never sent
// policy_body — the PolicySourcePanel falls back to a hash-only display).
func (h *PolicyHandler) GetBody(w http.ResponseWriter, r *http.Request) {
	orgID, _ := r.Context().Value(orgIDKey).(string)
	if orgID == "" {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "org context required"})
		return
	}
	policyHash := chi.URLParam(r, "policy_hash")
	if policyHash == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "policy_hash required"})
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()

	var body string
	err := h.db.QueryRow(ctx,
		`SELECT body FROM policy_bodies WHERE policy_hash = $1 AND org_id = $2`,
		policyHash, orgID,
	).Scan(&body)
	if errors.Is(err, pgx.ErrNoRows) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "policy body not found for this org"})
		return
	}
	if err != nil {
		h.log.Error("failed to fetch policy body", "error", err,
			"policy_hash", policyHash, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "query failed"})
		return
	}

	writeJSON(w, http.StatusOK, map[string]string{
		"policy_hash": policyHash,
		"body":        body,
	})
}
