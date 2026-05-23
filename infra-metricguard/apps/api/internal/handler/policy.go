package handler

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"time"

	"github.com/metricguard/api/internal/model"
)

// policyUploadMaxBytes caps the POST /api/v1/policies/results body at
// 1 MiB. A policy result is a report_id plus a bounded set of rule
// outcomes; 1 MiB is well above any real evaluation and bounds the
// authenticated JSON endpoint. (G1)
const policyUploadMaxBytes = 1 << 20

// PolicyHandler serves policy evaluation results.
type PolicyHandler struct {
	db  DB
	log *slog.Logger
}

// NewPolicyHandler creates a new PolicyHandler.
func NewPolicyHandler(db DB, log *slog.Logger) *PolicyHandler {
	return &PolicyHandler{db: db, log: log}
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

	rows, err := h.db.Query(ctx, `
		SELECT pr.id, pr.report_id, pr.org_id, pr.policy_hash, pr.passed, pr.violations, pr.evaluated_at,
		       sr.repository
		FROM policy_results pr
		JOIN sarif_reports sr ON sr.id = pr.report_id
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
		Repository string `json:"repository"`
	}

	var results []PolicyResultWithRepo
	for rows.Next() {
		var r PolicyResultWithRepo
		if err := rows.Scan(&r.ID, &r.ReportID, &r.OrgID, &r.PolicyHash, &r.Passed,
			&r.Violations, &r.EvaluatedAt, &r.Repository); err != nil {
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
	if err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "report not found"})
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

	h.log.Info("policy result stored",
		"id", id, "org_id", orgID, "report_id", req.ReportID,
		"passed", req.Passed, "violations", len(req.Violations))

	writeJSON(w, http.StatusCreated, map[string]any{
		"id":         id,
		"passed":     req.Passed,
		"violations": len(req.Violations),
	})
}
