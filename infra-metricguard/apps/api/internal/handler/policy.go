package handler

import (
	"context"
	"log/slog"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/metricguard/api/internal/model"
)

// PolicyHandler serves policy evaluation results.
type PolicyHandler struct {
	db  *pgxpool.Pool
	log *slog.Logger
}

// NewPolicyHandler creates a new PolicyHandler.
func NewPolicyHandler(db *pgxpool.Pool, log *slog.Logger) *PolicyHandler {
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
