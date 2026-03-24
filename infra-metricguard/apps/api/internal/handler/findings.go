package handler

import (
	"context"
	"log/slog"
	"net/http"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/metricguard/api/internal/integration"
	"github.com/metricguard/api/internal/model"
)

// FindingsHandler serves enriched finding data for the dashboard.
type FindingsHandler struct {
	db   *pgxpool.Pool
	log  *slog.Logger
	jira *integration.JiraClient
}

// NewFindingsHandler creates a new FindingsHandler.
func NewFindingsHandler(db *pgxpool.Pool, log *slog.Logger, jira *integration.JiraClient) *FindingsHandler {
	return &FindingsHandler{db: db, log: log, jira: jira}
}

// List returns findings for the authenticated org.
// GET /api/v1/findings?severity=critical&status=open
func (h *FindingsHandler) List(w http.ResponseWriter, r *http.Request) {
	orgID, _ := r.Context().Value(orgIDKey).(string)
	if orgID == "" {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "org context required"})
		return
	}

	severity := r.URL.Query().Get("severity")
	status := r.URL.Query().Get("status")

	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()

	query := `SELECT id, rule_id, severity, message, repository, file_path,
	                 confidence, estimated_monthly_cost, status, created_at
	          FROM findings WHERE org_id = $1`
	args := []any{orgID}
	argIdx := 2

	if severity != "" {
		query += ` AND severity = $` + itoa(argIdx)
		args = append(args, severity)
		argIdx++
	}
	if status != "" {
		query += ` AND status = $` + itoa(argIdx)
		args = append(args, status)
		argIdx++
	}
	query += ` ORDER BY created_at DESC LIMIT 100`

	rows, err := h.db.Query(ctx, query, args...)
	if err != nil {
		h.log.Error("failed to query findings", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "query failed"})
		return
	}
	defer rows.Close()

	var findings []model.FindingSummary
	for rows.Next() {
		var f model.FindingSummary
		if err := rows.Scan(&f.ID, &f.RuleID, &f.Severity, &f.Message, &f.Repository,
			&f.FilePath, &f.Confidence, &f.EstimatedMonthlyCost, &f.Status, &f.CreatedAt); err != nil {
			h.log.Error("failed to scan finding", "error", err)
			continue
		}
		findings = append(findings, f)
	}

	if findings == nil {
		findings = []model.FindingSummary{}
	}

	writeJSON(w, http.StatusOK, findings)
}

// GetByID returns a single finding with full detail (code diff, DFA trace).
// GET /api/v1/findings/{id}
func (h *FindingsHandler) GetByID(w http.ResponseWriter, r *http.Request) {
	orgID, _ := r.Context().Value(orgIDKey).(string)
	findingID := chi.URLParam(r, "id")

	if orgID == "" || findingID == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "org_id and finding id required"})
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()

	var f model.Finding
	var rawCodeBefore, rawCodeAfter string
	err := h.db.QueryRow(ctx,
		`SELECT id, report_id, org_id, rule_id, severity, message, repository, file_path,
		        start_line, end_line, confidence, is_true_positive, engine_name, engine_version,
		        dfa_trace, code_before, code_after, remediation_hint,
		        estimated_monthly_cost, metric_cardinality, status, jira_issue_key,
		        created_at, resolved_at
		 FROM findings WHERE id = $1 AND org_id = $2`,
		findingID, orgID,
	).Scan(
		&f.ID, &f.ReportID, &f.OrgID, &f.RuleID, &f.Severity, &f.Message,
		&f.Repository, &f.FilePath, &f.StartLine, &f.EndLine,
		&f.Confidence, &f.IsTruePositive, &f.EngineName, &f.EngineVersion,
		&f.DFATrace, &rawCodeBefore, &rawCodeAfter, &f.RemediationHint,
		&f.EstimatedMonthlyCost, &f.MetricCardinality, &f.Status, &f.JiraIssueKey,
		&f.CreatedAt, &f.ResolvedAt,
	)
	f.CodeBefore = model.SplitLines(rawCodeBefore)
	f.CodeAfter = model.SplitLines(rawCodeAfter)

	if err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "finding not found"})
		return
	}

	writeJSON(w, http.StatusOK, f)
}

// Hotspots returns cardinality hotspot aggregation by repository.
// GET /api/v1/findings/hotspots
func (h *FindingsHandler) Hotspots(w http.ResponseWriter, r *http.Request) {
	orgID, _ := r.Context().Value(orgIDKey).(string)
	if orgID == "" {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "org context required"})
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()

	rows, err := h.db.Query(ctx, `
		SELECT repository,
		       COUNT(*) AS total_findings,
		       COUNT(*) FILTER (WHERE severity = 'critical') AS critical_count,
		       COUNT(*) FILTER (WHERE severity = 'high') AS high_count,
		       COALESCE(SUM(estimated_monthly_cost), 0) AS estimated_cost,
		       COALESCE(MAX(metric_cardinality), 0) AS top_cardinality
		FROM findings
		WHERE org_id = $1 AND status = 'open'
		GROUP BY repository
		ORDER BY estimated_cost DESC
		LIMIT 20`,
		orgID,
	)
	if err != nil {
		h.log.Error("failed to query hotspots", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "query failed"})
		return
	}
	defer rows.Close()

	var hotspots []model.CardinalityHotspot
	for rows.Next() {
		var h model.CardinalityHotspot
		if err := rows.Scan(&h.Repository, &h.TotalFindings, &h.CriticalCount,
			&h.HighCount, &h.EstimatedCost, &h.TopCardinality); err != nil {
			continue
		}
		hotspots = append(hotspots, h)
	}

	if hotspots == nil {
		hotspots = []model.CardinalityHotspot{}
	}

	writeJSON(w, http.StatusOK, hotspots)
}

// Overview returns aggregate FinOps metrics.
// GET /api/v1/findings/overview
func (h *FindingsHandler) Overview(w http.ResponseWriter, r *http.Request) {
	orgID, _ := r.Context().Value(orgIDKey).(string)
	if orgID == "" {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "org context required"})
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()

	var ov model.FinOpsOverview

	err := h.db.QueryRow(ctx, `
		SELECT
			COALESCE(SUM(estimated_monthly_cost) FILTER (WHERE status = 'open'), 0),
			COALESCE(SUM(estimated_monthly_cost) FILTER (WHERE status = 'open'), 0),
			COALESCE(SUM(estimated_monthly_cost) FILTER (WHERE status = 'resolved'), 0),
			COUNT(*) FILTER (WHERE status = 'open'),
			COUNT(*) FILTER (WHERE status = 'resolved')
		FROM findings WHERE org_id = $1`,
		orgID,
	).Scan(&ov.TotalEstimatedCost, &ov.PotentialSavings, &ov.ResolvedSavings,
		&ov.OpenFindingsCount, &ov.ResolvedFindingsCount)

	if err != nil {
		h.log.Error("failed to query overview", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "query failed"})
		return
	}

	// Total scans from sarif_reports
	h.db.QueryRow(ctx, `SELECT COUNT(*) FROM sarif_reports WHERE org_id = $1`, orgID).Scan(&ov.TotalScans)

	writeJSON(w, http.StatusOK, ov)
}

// CreateJiraIssue manually creates a Jira issue for a specific finding.
// POST /api/v1/findings/{id}/jira
func (h *FindingsHandler) CreateJiraIssue(w http.ResponseWriter, r *http.Request) {
	orgID, _ := r.Context().Value(orgIDKey).(string)
	findingID := chi.URLParam(r, "id")

	if orgID == "" || findingID == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "org_id and finding id required"})
		return
	}

	if !h.jira.Enabled() {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{
			"error": "Jira integration not configured. Set JIRA_BASE_URL, JIRA_EMAIL, and JIRA_API_TOKEN.",
		})
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()

	// Load the finding
	var f model.Finding
	err := h.db.QueryRow(ctx,
		`SELECT id, rule_id, severity, message, repository, file_path, jira_issue_key
		 FROM findings WHERE id = $1 AND org_id = $2`,
		findingID, orgID,
	).Scan(&f.ID, &f.RuleID, &f.Severity, &f.Message, &f.Repository, &f.FilePath, &f.JiraIssueKey)
	if err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "finding not found"})
		return
	}

	// Don't create duplicate tickets
	if f.JiraIssueKey != "" {
		writeJSON(w, http.StatusConflict, map[string]any{
			"error":          "Jira issue already exists",
			"jira_issue_key": f.JiraIssueKey,
		})
		return
	}

	// Create the Jira issue
	issueKey, err := h.jira.CreateIssue(integration.CriticalFinding{
		RuleID:     f.RuleID,
		Severity:   f.Severity,
		Repository: f.Repository,
		FilePath:   f.FilePath,
		Message:    f.Message,
	})
	if err != nil {
		h.log.Error("failed to create Jira issue", "error", err, "finding_id", findingID)
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": "Jira API call failed: " + err.Error()})
		return
	}

	// Persist the issue key on the finding
	_, err = h.db.Exec(ctx,
		`UPDATE findings SET jira_issue_key = $1 WHERE id = $2 AND org_id = $3`,
		issueKey, findingID, orgID,
	)
	if err != nil {
		h.log.Error("failed to save jira issue key", "error", err, "key", issueKey)
	}

	h.log.Info("Jira issue created manually", "key", issueKey, "finding_id", findingID, "org_id", orgID)

	writeJSON(w, http.StatusCreated, map[string]string{
		"jira_issue_key": issueKey,
		"message":        "Jira issue created successfully",
	})
}

func itoa(n int) string {
	return string(rune('0' + n))
}
