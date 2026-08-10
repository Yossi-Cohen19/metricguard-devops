package handler

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/metricguard/api/internal/integration"
	"github.com/metricguard/api/internal/model"
)

// FindingsHandler serves enriched finding data for the dashboard.
type FindingsHandler struct {
	db   DB
	log  *slog.Logger
	jira *integration.JiraClient
}

// NewFindingsHandler creates a new FindingsHandler.
func NewFindingsHandler(db DB, log *slog.Logger, jira *integration.JiraClient) *FindingsHandler {
	return &FindingsHandler{db: db, log: log, jira: jira}
}

// defaultFindingsLimit / maxFindingsLimit bound the page size for the
// GET /api/v1/findings endpoint. The pre-Sprint-29 handler had a
// hard-coded LIMIT 200 with no pagination — Enterprise customers
// with 5000 open findings only ever saw the most-recent 200. Sprint
// 29 (G1-10) keeps the default snug (the dashboard's lazy-load list
// is the only consumer today) but raises the cap so power users can
// drain the whole set via `?limit=1000&offset=...`.
const (
	defaultFindingsLimit = 200
	maxFindingsLimit     = 1000
	maxFindingIDsFilter  = 1000
)

func int64Ptr(v pgtype.Int8) *int64 {
	if !v.Valid {
		return nil
	}
	n := v.Int64
	return &n
}

func boolPtr(v pgtype.Bool) *bool {
	if !v.Valid {
		return nil
	}
	b := v.Bool
	return &b
}

func normalizeFindingIDs(raw string) (string, bool) {
	parts := strings.Split(raw, ",")
	ids := make([]string, 0, len(parts))
	for _, part := range parts {
		id := strings.TrimSpace(part)
		if id == "" {
			continue
		}
		if len(ids) >= maxFindingIDsFilter || !isUUIDLike(id) {
			return "", false
		}
		ids = append(ids, id)
	}
	return strings.Join(ids, ","), true
}

func isUUIDLike(s string) bool {
	if len(s) < 32 || len(s) > 36 {
		return false
	}
	for _, r := range s {
		if (r >= '0' && r <= '9') || (r >= 'a' && r <= 'f') || (r >= 'A' && r <= 'F') || r == '-' {
			continue
		}
		return false
	}
	return true
}

// List returns findings for the authenticated org.
// GET /api/v1/findings?severity=critical&status=open&limit=200&offset=0
//
// G1-10: response shape now includes `findings`, `total`, `limit`,
// and `offset` so the dashboard can render an honest
// "N of M findings" caption and paginate forward. Backward-compat:
// callers that ignore the new envelope keys still see the same
// array under `findings`.
func (h *FindingsHandler) List(w http.ResponseWriter, r *http.Request) {
	orgID, _ := r.Context().Value(orgIDKey).(string)
	if orgID == "" {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "org context required"})
		return
	}

	severity := r.URL.Query().Get("severity")
	status := r.URL.Query().Get("status")
	owner := r.URL.Query().Get("owner")
	repo := r.URL.Query().Get("repository")
	showSuppressed := r.URL.Query().Get("suppressed") == "true"
	sortParam := r.URL.Query().Get("sort")
	findingIDsRaw := r.URL.Query().Get("finding_ids")

	limit := defaultFindingsLimit
	if v := r.URL.Query().Get("limit"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 {
			if n > maxFindingsLimit {
				n = maxFindingsLimit
			}
			limit = n
		}
	}
	offset := 0
	if v := r.URL.Query().Get("offset"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n >= 0 {
			offset = n
		}
	}

	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()

	whereClause := ` WHERE org_id = $1`
	args := []any{orgID}
	argIdx := 2

	if severity != "" {
		whereClause += fmt.Sprintf(` AND severity = $%d`, argIdx)
		args = append(args, severity)
		argIdx++
	}
	if status != "" {
		whereClause += fmt.Sprintf(` AND status = $%d`, argIdx)
		args = append(args, status)
		argIdx++
	} else if !showSuppressed {
		whereClause += ` AND status != 'suppressed'`
	}
	if owner != "" {
		whereClause += fmt.Sprintf(` AND owner = $%d`, argIdx)
		args = append(args, owner)
		argIdx++
	}
	if repo != "" {
		whereClause += fmt.Sprintf(` AND repository = $%d`, argIdx)
		args = append(args, repo)
		argIdx++
	}
	if findingIDsRaw != "" {
		findingIDs, ok := normalizeFindingIDs(findingIDsRaw)
		if !ok {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid finding_ids"})
			return
		}
		if findingIDs == "" {
			whereClause += ` AND false`
		} else {
			whereClause += fmt.Sprintf(` AND id = ANY(string_to_array($%d, ',')::uuid[])`, argIdx)
			args = append(args, findingIDs)
			argIdx++
		}
	}

	// Total count first — lets the dashboard render "N of M".
	var total int
	if err := h.db.QueryRow(ctx, `SELECT COUNT(*) FROM findings`+whereClause, args...).Scan(&total); err != nil {
		h.log.Error("failed to count findings", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "query failed"})
		return
	}

	// Plan 2 Inc 3 Task 3.3 — Teams detail drawer asks for the team's top-cost
	// findings. Whitelisted toggle (only "cost" flips the clause); NULLS LAST so
	// rows without an estimated cost don't pollute the head of the list. Default
	// (no sort param) preserves the pre-existing created_at DESC contract.
	orderBy := ` ORDER BY created_at DESC`
	if sortParam == "cost" {
		orderBy = ` ORDER BY estimated_monthly_cost DESC NULLS LAST, created_at DESC`
	}
	query := `SELECT id, rule_id, severity, message, repository, file_path,
		                 start_line, end_line, COALESCE(code_snippet, '') AS code_snippet,
		                 confidence, estimated_monthly_cost, cost_withheld, metric_cardinality,
		                 COALESCE(assumed_cardinality, metric_cardinality) AS assumed_cardinality,
		                 COALESCE(impact_cardinality_archetype, '') AS impact_cardinality_archetype,
		                 COALESCE(impact_assumption_source, '') AS impact_assumption_source,
		                 COALESCE(impact_cardinality_source, '') AS impact_cardinality_source,
		                 COALESCE(impact_platform, '') AS impact_platform,
		                 COALESCE(impact_unit_price_usd, 0) AS impact_unit_price_usd,
		                 COALESCE(impact_pricing_source, '') AS impact_pricing_source,
		                 COALESCE(impact_pricing_model, '') AS impact_pricing_model,
		                 status, owner, fingerprint,
		                 COALESCE(label_name, '') AS label_name,
		                 COALESCE(metric_name, '') AS metric_name,
		                 category, created_at,
		                 COALESCE(classification, '') AS classification,
		                 COALESCE(ssa_sink, '')       AS ssa_sink,
		                 COALESCE(fix_effort, '')     AS fix_effort,
		                 observed_cardinality,
		                 COALESCE(observed_window, '')   AS observed_window,
		                 COALESCE(observed_provider, '') AS observed_provider,
		                 COALESCE(lcfl_status, '')       AS lcfl_status
		          FROM findings` + whereClause + orderBy +
		fmt.Sprintf(` LIMIT $%d OFFSET $%d`, argIdx, argIdx+1)
	args = append(args, limit, offset)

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
		var observedCardinality pgtype.Int8
		// NULL series/cardinality (withheld) must survive to the JSON
		// response as null, not collapse to 0 at the Scan boundary.
		var metricCardinality, assumedCardinality pgtype.Int8
		var costWithheld pgtype.Bool
		if err := rows.Scan(&f.ID, &f.RuleID, &f.Severity, &f.Message, &f.Repository,
			&f.FilePath, &f.StartLine, &f.EndLine, &f.CodeSnippet,
			&f.Confidence, &f.EstimatedMonthlyCost, &costWithheld, &metricCardinality, &assumedCardinality,
			&f.ImpactCardinalityArchetype, &f.ImpactAssumptionSource, &f.ImpactCardinalitySource,
			&f.ImpactPlatform, &f.ImpactUnitPriceUSD, &f.ImpactPricingSource, &f.ImpactPricingModel,
			&f.Status,
			&f.Owner, &f.Fingerprint, &f.LabelName, &f.MetricName, &f.Category, &f.CreatedAt,
			&f.Classification, &f.SSASink, &f.FixEffort,
			&observedCardinality, &f.ObservedWindow, &f.ObservedProvider, &f.LCFLStatus); err != nil {
			h.log.Error("failed to scan finding", "error", err)
			continue
		}
		f.MetricCardinality = int64Ptr(metricCardinality)
		f.AssumedCardinality = int64Ptr(assumedCardinality)
		f.CostWithheld = boolPtr(costWithheld)
		f.ObservedCardinality = int64Ptr(observedCardinality)
		findings = append(findings, f)
	}
	if err := rows.Err(); err != nil {
		// rank=44: surface stream interruption instead of returning a partial
		// 200. A timeout mid-scan would silently truncate the findings list
		// and the dashboard would render "47 of 1000 findings" as the truth.
		h.log.Error("rows iteration error in List", "error", err)
		if errors.Is(err, context.DeadlineExceeded) {
			w.Header().Set("Retry-After", "5")
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "result stream interrupted; retry"})
		} else {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "result stream interrupted; retry"})
		}
		return
	}

	if findings == nil {
		findings = []model.FindingSummary{}
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"findings": findings,
		"total":    total,
		"limit":    limit,
		"offset":   offset,
	})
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
	var observedCardinality pgtype.Int8
	// NULL series/cardinality (withheld) must reach the JSON response as
	// null, not collapse to 0 at the Scan boundary.
	var metricCardinality, assumedCardinality pgtype.Int8
	var costWithheld pgtype.Bool
	err := h.db.QueryRow(ctx,
		// D2.4: the detail view now selects the enterprise columns it was
		// silently dropping (fingerprint/owner/label/metric/tier/category/
		// engine_commit/suppression_reason) plus the Sprint-12 evidence +
		// classification columns added by migration 022, so the dashboard can
		// render the same provenance the local JSON path shows.
		`SELECT id, report_id, org_id, rule_id, severity, message, repository, file_path,
		        start_line, end_line, COALESCE(code_snippet, ''), confidence, is_true_positive, engine_name, engine_version,
		        engine_commit, dfa_trace, code_before, code_after, remediation_hint,
		        estimated_monthly_cost, cost_withheld, metric_cardinality,
		        COALESCE(assumed_cardinality, metric_cardinality),
		        COALESCE(impact_cardinality_archetype, ''), COALESCE(impact_assumption_source, ''),
		        COALESCE(impact_cardinality_source, ''), COALESCE(impact_platform, ''),
		        COALESCE(impact_unit_price_usd, 0), COALESCE(impact_pricing_source, ''),
		        COALESCE(impact_pricing_model, ''), COALESCE(impact_risk_description, ''),
		        status, jira_issue_key,
			        fingerprint, owner, suppression_reason, label_name, metric_name, scan_tier, category,
			        classification, ssa_sink, matched_gate, api_hint, cardinality_class,
			        engine_confidence, why_risky, taint_path, evidence,
			        observed_cardinality, COALESCE(observed_window, ''), COALESCE(observed_provider, ''), COALESCE(lcfl_status, ''),
			        created_at, resolved_at
			 FROM findings WHERE id = $1 AND org_id = $2`,
		findingID, orgID,
	).Scan(
		&f.ID, &f.ReportID, &f.OrgID, &f.RuleID, &f.Severity, &f.Message,
		&f.Repository, &f.FilePath, &f.StartLine, &f.EndLine, &f.CodeSnippet,
		&f.Confidence, &f.IsTruePositive, &f.EngineName, &f.EngineVersion,
		&f.EngineCommit, &f.DFATrace, &rawCodeBefore, &rawCodeAfter, &f.RemediationHint,
		&f.EstimatedMonthlyCost, &costWithheld, &metricCardinality, &assumedCardinality,
		&f.ImpactCardinalityArchetype, &f.ImpactAssumptionSource, &f.ImpactCardinalitySource,
		&f.ImpactPlatform, &f.ImpactUnitPriceUSD, &f.ImpactPricingSource,
		&f.ImpactPricingModel, &f.ImpactRiskDescription,
		&f.Status, &f.JiraIssueKey,
		&f.Fingerprint, &f.Owner, &f.SuppressionReason, &f.LabelName, &f.MetricName, &f.ScanTier, &f.Category,
		&f.Classification, &f.SSASink, &f.MatchedGate, &f.APIHint, &f.CardinalityClass,
		&f.EngineConfidence, &f.WhyRisky, &f.TaintPath, &f.Evidence,
		&observedCardinality, &f.ObservedWindow, &f.ObservedProvider, &f.LCFLStatus,
		&f.CreatedAt, &f.ResolvedAt,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "finding not found"})
		return
	}
	if err != nil {
		// G1-21: don't mask infra failures as 404. Operators chasing
		// "why does the customer's finding return 404" were sent down
		// the wrong path when a DB connection drop produced the same
		// response as a legitimate not-found.
		h.log.Error("findings: GetByID query failed", "error", err, "finding_id", findingID, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "query failed"})
		return
	}

	f.CodeBefore = model.SplitLines(rawCodeBefore)
	f.CodeAfter = model.SplitLines(rawCodeAfter)
	f.MetricCardinality = int64Ptr(metricCardinality)
	f.AssumedCardinality = int64Ptr(assumedCardinality)
	f.CostWithheld = boolPtr(costWithheld)
	f.ObservedCardinality = int64Ptr(observedCardinality)

	// D2.4: normalize the empty JSONB defaults ('{}' / '[]') to nil so the
	// `omitempty` tags drop them from the response. The dashboard distinguishes
	// "no evidence" from "empty evidence object" — leaving '{}' present would
	// suppress the DFA-trace fallback view and render an empty Taint Path block.
	if s := strings.TrimSpace(string(f.Evidence)); s == "" || s == "{}" {
		f.Evidence = nil
	}
	if s := strings.TrimSpace(string(f.TaintPath)); s == "" || s == "[]" {
		f.TaintPath = nil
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
		       COALESCE(SUM(estimated_monthly_cost)
		           FILTER (WHERE cost_withheld IS FALSE), 0) AS estimated_cost,
		       COUNT(*) FILTER (WHERE cost_withheld IS TRUE) AS cost_withheld_count,
		       COUNT(*) FILTER (WHERE cost_withheld IS NULL) AS cost_unknown_count,
		       MAX(metric_cardinality)
		           FILTER (WHERE metric_cardinality IS NOT NULL) AS top_cardinality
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
		var hs model.CardinalityHotspot
		var topCardinality pgtype.Int8
		if err := rows.Scan(&hs.Repository, &hs.TotalFindings, &hs.CriticalCount,
			&hs.HighCount, &hs.EstimatedCost, &hs.CostWithheldCount,
			&hs.CostUnknownCount, &topCardinality); err != nil {
			continue
		}
		hs.TopCardinality = int64Ptr(topCardinality)
		hotspots = append(hotspots, hs)
	}
	if err := rows.Err(); err != nil {
		// rank=44: same partial-200 trap as List.
		h.log.Error("rows iteration error in Hotspots", "error", err)
		if errors.Is(err, context.DeadlineExceeded) {
			w.Header().Set("Retry-After", "5")
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "result stream interrupted; retry"})
		} else {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "result stream interrupted; retry"})
		}
		return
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
			COALESCE(SUM(estimated_monthly_cost)
				FILTER (WHERE status = 'open' AND cost_withheld IS FALSE), 0),
			COALESCE(SUM(estimated_monthly_cost)
				FILTER (WHERE status = 'open' AND cost_withheld IS FALSE), 0),
			COALESCE(SUM(estimated_monthly_cost)
				FILTER (WHERE status = 'resolved' AND cost_withheld IS FALSE), 0),
			COUNT(*) FILTER (WHERE status = 'open'),
			COUNT(*) FILTER (WHERE status = 'resolved'),
			COUNT(*) FILTER (WHERE status = 'suppressed'),
			COUNT(*) FILTER (WHERE status = 'open' AND cost_withheld IS TRUE),
			COUNT(*) FILTER (WHERE status = 'open' AND cost_withheld IS NULL)
		FROM findings WHERE org_id = $1`,
		orgID,
	).Scan(&ov.TotalEstimatedCost, &ov.PotentialSavings, &ov.ResolvedSavings,
		&ov.OpenFindingsCount, &ov.ResolvedFindingsCount, &ov.SuppressedCount,
		&ov.OpenCostWithheldCount, &ov.OpenCostUnknownCount)

	if err != nil {
		h.log.Error("failed to query overview", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "query failed"})
		return
	}

	// Total scans
	if err := h.db.QueryRow(ctx, `SELECT COUNT(*) FROM sarif_reports WHERE org_id = $1`, orgID).Scan(&ov.TotalScans); err != nil {
		h.log.Warn("failed to query total scans", "error", err)
	}

	// rank=49: rolling 30-day scan count for the credits/_data.ts runway
	// upsell and the burn-rate card. Handler-derived (no materialized view)
	// per the rank=49 approval-matrix decision — recomputes per request,
	// no new infra to operate, and the indexed sarif_reports.created_at
	// makes the predicate cheap.
	if err := h.db.QueryRow(ctx,
		`SELECT COUNT(*) FROM sarif_reports WHERE org_id = $1 AND created_at >= NOW() - INTERVAL '30 days'`,
		orgID,
	).Scan(&ov.Scans30d); err != nil {
		h.log.Warn("failed to query 30d scans", "error", err)
	}

	// Team count
	if err := h.db.QueryRow(ctx, `SELECT COUNT(*) FROM teams WHERE org_id = $1`, orgID).Scan(&ov.TeamCount); err != nil {
		h.log.Warn("failed to query team count", "error", err)
	}

	// Policy pass rate
	var totalPolicies, passedPolicies int
	if err := h.db.QueryRow(ctx, `
		SELECT COUNT(*), COUNT(*) FILTER (WHERE passed = true)
		FROM policy_results WHERE org_id = $1`, orgID).Scan(&totalPolicies, &passedPolicies); err != nil {
		h.log.Warn("failed to query policy pass rate", "error", err)
	}
	if totalPolicies > 0 {
		ov.PolicyPassRate = float64(passedPolicies) / float64(totalPolicies)
	}

	// Baseline coverage (repos with at least one baseline)
	if err := h.db.QueryRow(ctx, `SELECT COUNT(DISTINCT repository) FROM baselines WHERE org_id = $1`, orgID).Scan(&ov.BaselineCoverage); err != nil {
		h.log.Warn("failed to query baseline coverage", "error", err)
	}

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
		`SELECT id, rule_id, severity, message, repository, file_path,
		        COALESCE(jira_issue_key, '') AS jira_issue_key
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
		// G1-08: the upstream Jira error string can carry the Jira
		// host URL, project key, and auth state — none of which the
		// caller needs and all of which leak the customer's Jira
		// topology into browser dev-tools / HAR captures / third-
		// party error trackers. Log internally; return a fixed
		// message.
		h.log.Error("failed to create Jira issue", "error", err, "finding_id", findingID, "org_id", orgID)
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": "Jira API call failed — check integration settings"})
		return
	}

	// Persist the issue key on the finding.
	//
	// Audit batch rank=10 — empty-key guard prevents orphan tickets when a
	// user double-clicks Create-Jira. Without the WHERE jira_issue_key=''
	// predicate, two concurrent requests would both pass the line 394 read
	// (both see an empty key), both call CreateIssue (two real Jira tickets
	// created), and both UPDATE — the second UPDATE overwrites the first,
	// leaving the first ticket orphaned. With the predicate the second
	// UPDATE matches zero rows and we log + 409 instead of clobbering.
	tag, err := h.db.Exec(ctx,
		`UPDATE findings SET jira_issue_key = $1
		 WHERE id = $2 AND org_id = $3
		   AND (jira_issue_key IS NULL OR jira_issue_key = '')`,
		issueKey, findingID, orgID,
	)
	if err != nil {
		h.log.Error("failed to save jira issue key", "error", err, "key", issueKey, "finding_id", findingID, "org_id", orgID)
	} else if tag.RowsAffected() == 0 {
		// A parallel CreateJiraIssue won. Surface the orphan in the log so
		// the operator can reconcile in Jira; the caller still gets a 409
		// rather than a misleading 200 with the orphan ticket key.
		h.log.Warn("jira issue orphaned by concurrent CreateJiraIssue (key not persisted)",
			"orphan_key", issueKey, "finding_id", findingID, "org_id", orgID)
		writeJSON(w, http.StatusConflict, map[string]any{
			"error":             "Jira issue already exists (concurrent request won)",
			"orphan_jira_issue": issueKey,
			"reconcile_in_jira": true,
		})
		return
	}

	h.log.Info("Jira issue created manually", "key", issueKey, "finding_id", findingID, "org_id", orgID)

	writeJSON(w, http.StatusCreated, map[string]string{
		"jira_issue_key": issueKey,
		"message":        "Jira issue created successfully",
	})
}

// Timeline returns cost aggregates grouped by scan date for the FinOps debt chart.
// GET /api/v1/findings/timeline?days=30
func (h *FindingsHandler) Timeline(w http.ResponseWriter, r *http.Request) {
	orgID, _ := r.Context().Value(orgIDKey).(string)
	if orgID == "" {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "org context required"})
		return
	}

	days := 30
	if d := r.URL.Query().Get("days"); d == "60" {
		days = 60
	} else if d == "90" {
		days = 90
	}

	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()

	rows, err := h.db.Query(ctx, `
		SELECT
			TO_CHAR(sr.created_at::date, 'YYYY-MM-DD') AS scan_date,
			COALESCE(SUM(f.estimated_monthly_cost)
				FILTER (WHERE f.status = 'open' AND f.cost_withheld IS FALSE), 0) AS total_cost,
			COUNT(*) FILTER (WHERE f.status = 'open') AS open_findings,
			COUNT(*) FILTER (WHERE f.status = 'open' AND f.cost_withheld IS TRUE)
				AS open_cost_withheld_count,
			COUNT(*) FILTER (WHERE f.status = 'open' AND f.cost_withheld IS NULL)
				AS open_cost_unknown_count,
			COUNT(*) FILTER (WHERE f.status = 'resolved') AS resolved_findings,
			COUNT(*) FILTER (WHERE f.status = 'suppressed') AS suppressed_count
		FROM sarif_reports sr
		LEFT JOIN findings f ON f.report_id = sr.id
		WHERE sr.org_id = $1 AND sr.created_at >= NOW() - INTERVAL '1 day' * $2
		GROUP BY sr.created_at::date
		ORDER BY scan_date`,
		orgID, days,
	)
	if err != nil {
		h.log.Error("failed to query timeline", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "query failed"})
		return
	}
	defer rows.Close()

	var points []model.TimelinePoint
	for rows.Next() {
		var p model.TimelinePoint
		if err := rows.Scan(&p.Date, &p.TotalCost, &p.OpenFindings,
			&p.OpenCostWithheldCount, &p.OpenCostUnknownCount,
			&p.ResolvedFindings, &p.SuppressedCount); err != nil {
			continue
		}
		points = append(points, p)
	}
	if err := rows.Err(); err != nil {
		// rank=44: same partial-200 trap as List.
		h.log.Error("rows iteration error in Timeline", "error", err)
		if errors.Is(err, context.DeadlineExceeded) {
			w.Header().Set("Retry-After", "5")
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "result stream interrupted; retry"})
		} else {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "result stream interrupted; retry"})
		}
		return
	}

	if points == nil {
		points = []model.TimelinePoint{}
	}

	writeJSON(w, http.StatusOK, points)
}

// ByOwner returns findings grouped by CODEOWNERS team for the leaderboard.
// GET /api/v1/findings/by-owner
//
// Plan 4 Phase 2 Task 8.5 — optional ?at=<RFC3339> param snapshots the
// leaderboard at a prior moment, by filtering rows to those that existed and
// were still unresolved at that timestamp (used by /teams to compute
// week-over-week DeltaChips). Without ?at, behavior is byte-identical to the
// pre-Task-8.5 query.
func (h *FindingsHandler) ByOwner(w http.ResponseWriter, r *http.Request) {
	orgID, _ := r.Context().Value(orgIDKey).(string)
	if orgID == "" {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "org context required"})
		return
	}

	// Period-snapshot filter: parse before any DB work so invalid input is
	// rejected with a stable error envelope BEFORE we open a query slot.
	atRaw := r.URL.Query().Get("at")
	var atTime time.Time
	var haveAt bool
	if atRaw != "" {
		parsed, err := time.Parse(time.RFC3339, atRaw)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid at: must be RFC3339"})
			return
		}
		atTime = parsed
		haveAt = true
	}

	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()

	var (
		rows pgx.Rows
		err  error
	)
	if haveAt {
		// $2 = at: row counted only if it existed (created_at <= at) and was
		// still open at that moment (resolved_at IS NULL OR resolved_at > at).
		// Status filter is dropped here — a row CURRENTLY resolved was OPEN at
		// any earlier point before its resolved_at, so the time predicate
		// subsumes status for the snapshot.
		rows, err = h.db.Query(ctx, `
		SELECT
			COALESCE(NULLIF(f.owner, ''), 'unassigned') AS team,
			COALESCE(t.display_name, COALESCE(NULLIF(f.owner, ''), 'Unassigned')) AS display_name,
			COUNT(*) AS total_findings,
			COUNT(*) FILTER (WHERE f.severity = 'critical') AS critical_count,
			COUNT(*) FILTER (WHERE f.severity = 'high') AS high_count,
			COALESCE(SUM(f.estimated_monthly_cost)
				FILTER (WHERE f.cost_withheld IS FALSE), 0) AS estimated_cost,
			COUNT(*) FILTER (WHERE f.cost_withheld IS TRUE) AS cost_withheld_count,
			COUNT(*) FILTER (WHERE f.cost_withheld IS NULL) AS cost_unknown_count,
			(SELECT f2.repository FROM findings f2
			 WHERE f2.org_id = f.org_id AND f2.owner = f.owner
			   AND f2.created_at <= $2
			   AND (f2.resolved_at IS NULL OR f2.resolved_at > $2)
			   AND f2.cost_withheld IS FALSE
			 GROUP BY f2.repository ORDER BY SUM(f2.estimated_monthly_cost) DESC LIMIT 1
			) AS top_repository
		FROM findings f
		LEFT JOIN teams t ON t.org_id = f.org_id AND t.name = f.owner
		WHERE f.org_id = $1
		  AND f.created_at <= $2
		  AND (f.resolved_at IS NULL OR f.resolved_at > $2)
		GROUP BY f.owner, f.org_id, t.display_name
		ORDER BY estimated_cost DESC`,
			orgID, atTime,
		)
	} else {
		rows, err = h.db.Query(ctx, `
		SELECT
			COALESCE(NULLIF(f.owner, ''), 'unassigned') AS team,
			COALESCE(t.display_name, COALESCE(NULLIF(f.owner, ''), 'Unassigned')) AS display_name,
			COUNT(*) AS total_findings,
			COUNT(*) FILTER (WHERE f.severity = 'critical') AS critical_count,
			COUNT(*) FILTER (WHERE f.severity = 'high') AS high_count,
			COALESCE(SUM(f.estimated_monthly_cost)
				FILTER (WHERE f.cost_withheld IS FALSE), 0) AS estimated_cost,
			COUNT(*) FILTER (WHERE f.cost_withheld IS TRUE) AS cost_withheld_count,
			COUNT(*) FILTER (WHERE f.cost_withheld IS NULL) AS cost_unknown_count,
			(SELECT f2.repository FROM findings f2
			 WHERE f2.org_id = f.org_id AND f2.owner = f.owner AND f2.status = 'open'
			   AND f2.cost_withheld IS FALSE
			 GROUP BY f2.repository ORDER BY SUM(f2.estimated_monthly_cost) DESC LIMIT 1
			) AS top_repository
		FROM findings f
		LEFT JOIN teams t ON t.org_id = f.org_id AND t.name = f.owner
		WHERE f.org_id = $1 AND f.status = 'open'
		GROUP BY f.owner, f.org_id, t.display_name
		ORDER BY estimated_cost DESC`,
			orgID,
		)
	}
	if err != nil {
		h.log.Error("failed to query by-owner", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "query failed"})
		return
	}
	defer rows.Close()

	var teams []model.TeamSummary
	for rows.Next() {
		var t model.TeamSummary
		var topRepo *string
		if err := rows.Scan(&t.Name, &t.DisplayName, &t.TotalFindings, &t.CriticalCount,
			&t.HighCount, &t.EstimatedCost, &t.CostWithheldCount,
			&t.CostUnknownCount, &topRepo); err != nil {
			continue
		}
		if topRepo != nil {
			t.TopRepository = *topRepo
		}
		teams = append(teams, t)
	}
	if err := rows.Err(); err != nil {
		// rank=44: same partial-200 trap as List.
		h.log.Error("rows iteration error in ByOwner", "error", err)
		if errors.Is(err, context.DeadlineExceeded) {
			w.Header().Set("Retry-After", "5")
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "result stream interrupted; retry"})
		} else {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "result stream interrupted; retry"})
		}
		return
	}

	if teams == nil {
		teams = []model.TeamSummary{}
	}

	writeJSON(w, http.StatusOK, teams)
}

// ByRepository returns cost breakdown by repository.
// GET /api/v1/findings/by-repository
func (h *FindingsHandler) ByRepository(w http.ResponseWriter, r *http.Request) {
	orgID, _ := r.Context().Value(orgIDKey).(string)
	if orgID == "" {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "org context required"})
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()

	rows, err := h.db.Query(ctx, `
		SELECT
			repository,
			COALESCE(SUM(estimated_monthly_cost)
				FILTER (WHERE cost_withheld IS FALSE), 0) AS total_cost,
			COUNT(*) FILTER (WHERE cost_withheld IS TRUE) AS cost_withheld_count,
			COUNT(*) FILTER (WHERE cost_withheld IS NULL) AS cost_unknown_count,
			COUNT(*) AS finding_count,
			COUNT(*) FILTER (WHERE severity = 'critical') AS critical_count,
			COUNT(*) FILTER (WHERE severity = 'high') AS high_count
		FROM findings
		WHERE org_id = $1 AND status = 'open'
		GROUP BY repository
		ORDER BY total_cost DESC
		LIMIT 20`,
		orgID,
	)
	if err != nil {
		h.log.Error("failed to query by-repository", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "query failed"})
		return
	}
	defer rows.Close()

	var repos []model.RepositoryCost
	for rows.Next() {
		var rc model.RepositoryCost
		if err := rows.Scan(&rc.Repository, &rc.TotalCost, &rc.CostWithheldCount,
			&rc.CostUnknownCount, &rc.FindingCount, &rc.CriticalCount, &rc.HighCount); err != nil {
			continue
		}
		repos = append(repos, rc)
	}
	if err := rows.Err(); err != nil {
		// rank=44: same partial-200 trap as List.
		h.log.Error("rows iteration error in ByRepository", "error", err)
		if errors.Is(err, context.DeadlineExceeded) {
			w.Header().Set("Retry-After", "5")
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "result stream interrupted; retry"})
		} else {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "result stream interrupted; retry"})
		}
		return
	}

	if repos == nil {
		repos = []model.RepositoryCost{}
	}

	writeJSON(w, http.StatusOK, repos)
}

// ByOwnerResolved returns owners ranked by the SUM of estimated_monthly_cost
// over RESOLVED findings in the lookback window (default: last 90 days, to
// match the WallOfFame card subtitle). Includes findings_closed count and
// median_days_to_fix (percentile_cont(0.5) on the resolved_at - created_at
// interval, expressed in days). Drives the /teams Wall of Fame card.
//
// GET /api/v1/findings/by-owner/resolved
//
// Plan 4 Phase 2 Task 8.9 — replaces the deriveResolved(teams) heuristic on
// the /teams page (which surfaced teams with zero CURRENT debt but no
// historical cost signal) with a real per-team resolved-findings record plus
// the prior modeled monthly estimate. Returns `[]` (not null) when no resolved
// rows exist so the frontend can render the teaching empty state cleanly.
func (h *FindingsHandler) ByOwnerResolved(w http.ResponseWriter, r *http.Request) {
	orgID, _ := r.Context().Value(orgIDKey).(string)
	if orgID == "" {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "org context required"})
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()

	// SQL: aggregate resolved rows over the last 90 days. percentile_cont(0.5)
	// WITHIN GROUP returns the per-team median days-to-fix; we divide the
	// epoch-seconds interval by 86400 to get days. Status='resolved' AND
	// resolved_at IS NOT NULL is defensive — the CHECK constraint pins
	// status values, but resolved_at can lag on hand-edits.
	rows, err := h.db.Query(ctx, `
		SELECT
			COALESCE(NULLIF(f.owner, ''), 'unassigned') AS team,
			t.display_name AS display_name,
			COALESCE(SUM(f.estimated_monthly_cost)
				FILTER (WHERE f.cost_withheld IS FALSE), 0) AS resolved_cost,
			COUNT(*) FILTER (WHERE f.cost_withheld IS TRUE) AS cost_withheld_count,
			COUNT(*) FILTER (WHERE f.cost_withheld IS NULL) AS cost_unknown_count,
			COUNT(*) AS findings_closed,
			COALESCE(
				percentile_cont(0.5) WITHIN GROUP (
					ORDER BY EXTRACT(EPOCH FROM (f.resolved_at - f.created_at)) / 86400.0
				), 0
			) AS median_days_to_fix
		FROM findings f
		LEFT JOIN teams t ON t.org_id = f.org_id AND t.name = f.owner
		WHERE f.org_id = $1
		  AND f.status = 'resolved'
		  AND f.resolved_at IS NOT NULL
		  AND f.resolved_at >= NOW() - INTERVAL '90 days'
		GROUP BY f.owner, t.display_name
		ORDER BY resolved_cost DESC`,
		orgID,
	)
	if err != nil {
		h.log.Error("failed to query by-owner resolved", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "query failed"})
		return
	}
	defer rows.Close()

	teams := []model.ResolvedTeamSummary{}
	for rows.Next() {
		var rt model.ResolvedTeamSummary
		var displayName *string
		if err := rows.Scan(&rt.Name, &displayName, &rt.ResolvedCostPerMonth,
			&rt.CostWithheldCount, &rt.CostUnknownCount,
			&rt.FindingsClosed, &rt.MedianDaysToFix); err != nil {
			continue
		}
		if displayName != nil && *displayName != "" {
			rt.DisplayName = *displayName
		} else if rt.Name == "unassigned" {
			rt.DisplayName = "Unassigned"
		} else {
			rt.DisplayName = rt.Name
		}
		teams = append(teams, rt)
	}
	if err := rows.Err(); err != nil {
		// rank=44 — same partial-200 trap as List / ByOwner.
		h.log.Error("rows iteration error in ByOwnerResolved", "error", err)
		if errors.Is(err, context.DeadlineExceeded) {
			w.Header().Set("Retry-After", "5")
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "result stream interrupted; retry"})
		} else {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "result stream interrupted; retry"})
		}
		return
	}

	writeJSON(w, http.StatusOK, teams)
}

// Plan 4 Phase 2 Task 8.7 — bounds on the trend endpoint window + owners.
// weeks=4 default mirrors the PodiumSparkline strip width (4 markers); 26
// caps the worst-case window at half a year so a single request cannot fan
// the report-scan join across years of history. 10 owners caps the per-call
// SQL fan-out (one round-trip serves all of them via WHERE owner = ANY($N)).
const (
	defaultTrendWeeks = 4
	maxTrendWeeks     = 26
	maxTrendOwners    = 10
)

// trendPoint is one (week, $cost) datapoint in a per-owner series.
type trendPoint struct {
	WeekStart         string  `json:"week_start"`
	Cost              float64 `json:"cost"`
	FindingCount      int     `json:"finding_count"`
	CostWithheldCount int     `json:"cost_withheld_count"`
	CostUnknownCount  int     `json:"cost_unknown_count"`
}

// trendSeries is one owner's weekly cost series for the sparkline.
type trendSeries struct {
	Owner  string       `json:"owner"`
	Points []trendPoint `json:"points"`
}

// ByOwnerTrend returns a weekly per-owner cost-rollup history for the
// PodiumSparkline strip on the /teams page. The query rolls up
// estimated_monthly_cost by date_trunc('week', f.created_at) for each
// requested owner (top-3 by default cost on the caller side), then pads
// any missing weeks with zero so each series has exactly `weeks` points.
//
// GET /api/v1/findings/by-owner/trend?weeks=4&owners=team-x,team-y
//
// Defaults: weeks=4 (max 26); owners optional (when absent, all owners
// are returned subject to the org filter); owners clamped at 10 to keep
// the SQL fan-out bounded.
func (h *FindingsHandler) ByOwnerTrend(w http.ResponseWriter, r *http.Request) {
	orgID, _ := r.Context().Value(orgIDKey).(string)
	if orgID == "" {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "org context required"})
		return
	}

	weeks := defaultTrendWeeks
	if v := r.URL.Query().Get("weeks"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n < 1 {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid weeks: must be 1..26"})
			return
		}
		if n > maxTrendWeeks {
			n = maxTrendWeeks
		}
		weeks = n
	}

	// owners optional; "" → no owner filter (DB-side owner-set defines the
	// returned series). Comma-split, trim, drop empties, clamp at 10.
	var owners []string
	if v := r.URL.Query().Get("owners"); v != "" {
		for _, o := range strings.Split(v, ",") {
			o = strings.TrimSpace(o)
			if o == "" {
				continue
			}
			owners = append(owners, o)
			if len(owners) >= maxTrendOwners {
				break
			}
		}
	}

	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()

	// SQL strategy: date_trunc('week', f.created_at) bucket; cost SUM over
	// rows whose snapshot intersects the bucket (created_at <= bucket_end
	// AND (resolved_at IS NULL OR resolved_at > bucket_start)). To keep
	// the SQL simple and avoid a CTE-per-week, we just bucket by
	// f.created_at >= NOW() - INTERVAL '1 week' * $2 and sum cost. The
	// handler pads any weeks the DB didn't return (zero rows for that
	// week-owner) on the Go side.
	var (
		rows pgx.Rows
		err  error
	)
	if len(owners) > 0 {
		// $1 org, $2 weeks (int), $3 owners ([]string)
		rows, err = h.db.Query(ctx, `
			SELECT
				COALESCE(NULLIF(f.owner, ''), 'unassigned') AS owner,
				TO_CHAR(date_trunc('week', f.created_at)::date, 'YYYY-MM-DD') AS week_start,
				COALESCE(SUM(f.estimated_monthly_cost)
					FILTER (WHERE f.cost_withheld IS FALSE), 0) AS cost,
				COUNT(*) AS finding_count,
				COUNT(*) FILTER (WHERE f.cost_withheld IS TRUE) AS cost_withheld_count,
				COUNT(*) FILTER (WHERE f.cost_withheld IS NULL) AS cost_unknown_count
			FROM findings f
			WHERE f.org_id = $1
			  AND f.created_at >= date_trunc('week', NOW()) - INTERVAL '1 week' * ($2::int - 1)
			  AND COALESCE(NULLIF(f.owner, ''), 'unassigned') = ANY($3)
			GROUP BY owner, week_start
			ORDER BY owner, week_start`,
			orgID, weeks, owners,
		)
	} else {
		rows, err = h.db.Query(ctx, `
			SELECT
				COALESCE(NULLIF(f.owner, ''), 'unassigned') AS owner,
				TO_CHAR(date_trunc('week', f.created_at)::date, 'YYYY-MM-DD') AS week_start,
				COALESCE(SUM(f.estimated_monthly_cost)
					FILTER (WHERE f.cost_withheld IS FALSE), 0) AS cost,
				COUNT(*) AS finding_count,
				COUNT(*) FILTER (WHERE f.cost_withheld IS TRUE) AS cost_withheld_count,
				COUNT(*) FILTER (WHERE f.cost_withheld IS NULL) AS cost_unknown_count
			FROM findings f
			WHERE f.org_id = $1
			  AND f.created_at >= date_trunc('week', NOW()) - INTERVAL '1 week' * ($2::int - 1)
			GROUP BY owner, week_start
			ORDER BY owner, week_start`,
			orgID, weeks,
		)
	}
	if err != nil {
		h.log.Error("failed to query by-owner trend", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "query failed"})
		return
	}
	defer rows.Close()

	// Per-owner ordered list of weekly aggregate points. Insertion order preserved
	// via separate `order` slice so the response order is deterministic
	// (DB order: owner ASC). Owner → week_start → point.
	seenOwners := make(map[string]int) // owner → index in `order`
	var order []string
	byOwner := make(map[string]map[string]trendPoint) // owner → (week_start → point)
	for rows.Next() {
		var owner, week string
		var point trendPoint
		if err := rows.Scan(&owner, &week, &point.Cost, &point.FindingCount,
			&point.CostWithheldCount, &point.CostUnknownCount); err != nil {
			continue
		}
		point.WeekStart = week
		if _, ok := seenOwners[owner]; !ok {
			seenOwners[owner] = len(order)
			order = append(order, owner)
			byOwner[owner] = make(map[string]trendPoint)
		}
		byOwner[owner][week] = point
	}
	if err := rows.Err(); err != nil {
		// rank=44 — same partial-200 trap as List / ByOwner.
		h.log.Error("rows iteration error in ByOwnerTrend", "error", err)
		if errors.Is(err, context.DeadlineExceeded) {
			w.Header().Set("Retry-After", "5")
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "result stream interrupted; retry"})
		} else {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "result stream interrupted; retry"})
		}
		return
	}

	// If owners were explicitly requested, return a series for each (in the
	// caller's order) even if the DB returned no rows for them — this lets
	// the PodiumSparkline always render `weeks` points per rank.
	if len(owners) > 0 {
		order = order[:0]
		seenOwners = make(map[string]int, len(owners))
		for _, o := range owners {
			if _, ok := seenOwners[o]; ok {
				continue
			}
			seenOwners[o] = len(order)
			order = append(order, o)
			if _, ok := byOwner[o]; !ok {
				byOwner[o] = make(map[string]trendPoint)
			}
		}
	}

	// Compute the N week_start labels we want every series to carry. Use the
	// current ISO week as the right edge and step back (weeks-1) weeks.
	// We don't trust NOW() inside the response (DB clock skew, frozen-clock
	// tests, etc.) — instead we derive week labels from whatever the DB
	// returned. If we got zero rows total, we synthesize Monday-of-this-week
	// stepping back.
	weekLabels := buildWeekLabels(byOwner, weeks)

	series := make([]trendSeries, 0, len(order))
	for _, owner := range order {
		pointsByWeek := byOwner[owner]
		points := make([]trendPoint, len(weekLabels))
		for i, wk := range weekLabels {
			point := pointsByWeek[wk]
			point.WeekStart = wk
			points[i] = point
		}
		series = append(series, trendSeries{Owner: owner, Points: points})
	}

	writeJSON(w, http.StatusOK, map[string]any{"series": series})
}

// buildWeekLabels returns N ascending YYYY-MM-DD week-start labels. Prefers
// labels actually seen in the DB rows (so the test fixtures bind exact
// strings); when the DB returned fewer than `weeks` distinct weeks, fills in
// the missing labels by stepping back from the latest seen Monday (or from
// today's Monday if nothing was seen).
func buildWeekLabels(byOwner map[string]map[string]trendPoint, weeks int) []string {
	seen := make(map[string]struct{})
	for _, m := range byOwner {
		for w := range m {
			seen[w] = struct{}{}
		}
	}

	labels := make([]string, 0, len(seen))
	for w := range seen {
		labels = append(labels, w)
	}
	sort.Strings(labels)

	// If we have ≥weeks labels already, keep the most recent `weeks` of them.
	if len(labels) >= weeks {
		return labels[len(labels)-weeks:]
	}

	// We need to synthesize missing labels older than what we have. Anchor
	// at the most recent seen Monday; if nothing was seen, anchor at today's
	// Monday.
	var anchor time.Time
	if len(labels) > 0 {
		if t, err := time.Parse("2006-01-02", labels[len(labels)-1]); err == nil {
			anchor = t
		}
	}
	if anchor.IsZero() {
		now := time.Now().UTC()
		// Monday = weekday 1 in Go (Sunday = 0)
		offset := int(now.Weekday()) - 1
		if offset < 0 {
			offset = 6 // Sunday → 6 days back to Monday
		}
		anchor = time.Date(now.Year(), now.Month(), now.Day()-offset, 0, 0, 0, 0, time.UTC)
	}

	// Walk back from anchor to synthesize older labels until we have `weeks`.
	have := make(map[string]struct{})
	for _, l := range labels {
		have[l] = struct{}{}
	}
	cursor := anchor
	for len(labels) < weeks {
		s := cursor.Format("2006-01-02")
		if _, ok := have[s]; !ok {
			labels = append(labels, s)
			have[s] = struct{}{}
		}
		cursor = cursor.AddDate(0, 0, -7)
	}
	sort.Strings(labels)
	return labels[len(labels)-weeks:]
}

// bulkUpdateMaxBytes caps the request body for PATCH
// /api/v1/findings/bulk. 1000 IDs × ~40-byte UUID + JSON overhead
// comfortably fits in 64 KiB. Without this, a 50 MB body of a
// million IDs would be decoded into a `[]string` BEFORE the 1000-ID
// cap check, defeating the cap. (G1-15)
const bulkUpdateMaxBytes = 64 << 10

// BulkUpdate updates the status of multiple findings at once.
// PATCH /api/v1/findings/bulk
func (h *FindingsHandler) BulkUpdate(w http.ResponseWriter, r *http.Request) {
	orgID, _ := r.Context().Value(orgIDKey).(string)
	if orgID == "" {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "org context required"})
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, bulkUpdateMaxBytes)
	var req model.BulkUpdateRequest
	if err := decodeJSON(r, &req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid request body or body too large (max 64KiB)"})
		return
	}

	if len(req.FindingIDs) == 0 || req.Status == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "finding_ids and status required"})
		return
	}

	if len(req.FindingIDs) > 1000 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "max 1000 finding IDs per request"})
		return
	}

	// Validate status
	validStatuses := map[string]bool{"open": true, "resolved": true, "suppressed": true, "false_positive": true}
	if !validStatuses[req.Status] {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid status"})
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()

	// Audit batch rank=8 — preserve the existing suppression_reason when
	// the caller doesn't supply a new one. The prior `suppression_reason = $2`
	// unconditional set blanked audit-trail data on every status-only bulk
	// update (e.g. a Resolve-N click after a triage Suppress-with-reason),
	// silently destroying the per-row triage history.
	//
	// NULLIF + COALESCE: an empty reason ($2 = '') maps to NULL via NULLIF,
	// then COALESCE falls back to the existing column value. A non-empty
	// reason overrides as before.
	query := `UPDATE findings SET status = $1, suppression_reason = COALESCE(NULLIF($2, ''), suppression_reason)`
	if req.Status == "resolved" {
		query += `, resolved_at = NOW()`
	} else if req.Status == "open" {
		query += `, resolved_at = NULL`
	}
	query += ` WHERE org_id = $3 AND id = ANY($4)`

	tag, err := h.db.Exec(ctx, query, req.Status, req.Reason, orgID, req.FindingIDs)
	if err != nil {
		h.log.Error("failed to bulk update findings", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "update failed"})
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"updated": tag.RowsAffected(),
		"status":  req.Status,
	})
}

// Audit batch rank=11 — CreateJiraEpic bulk-ships a Sprint Planner selection
// as one Jira epic + one child issue per finding. The frontend proxy at
// `apps/frontend/src/app/api/proxy/findings/jira/epic/route.ts` enforces
// MAX_BATCH=100; this handler mirrors that ceiling.
const (
	epicCreateMaxBytes    = 4 << 10
	epicCreateMaxFindings = 100
	// epicCreateConcurrency keeps Jira API latency under the 30s server
	// WriteTimeout even when creating ~100 child issues (~0.5–1.0s each).
	epicCreateConcurrency = 10
)

// CreateJiraEpicRequest is the request body for POST /findings/jira/epic.
type CreateJiraEpicRequest struct {
	FindingIDs []string `json:"finding_ids"`
}

// CreateJiraEpicResponse is the response body shape. issue_keys is aligned
// with the de-duplicated finding_ids order; an empty string at position i
// means that finding's child issue creation failed (the epic was still
// created and is returned in epic_key).
type CreateJiraEpicResponse struct {
	EpicKey   string   `json:"epic_key"`
	IssueKeys []string `json:"issue_keys"`
}

// CreateJiraEpic creates a Jira epic for a Sprint Planner bulk-ship selection
// and a child Task issue per finding linked to the epic. POST /api/v1/findings/jira/epic.
//
// Cross-tenant guard: SELECT WHERE id = ANY($1) AND org_id = $2 — any
// requested ID that doesn't belong to the caller's org is treated as
// "not found" and the entire request is rejected with 404 before any
// Jira call is made. Concurrency-bounded (10) Jira create calls keep
// the handler under the 30s server WriteTimeout for the 100-row max batch.
//
// For findings that already have a jira_issue_key, the existing key is
// echoed in issue_keys and no new child issue is created (the epic does
// not subsume pre-existing tickets).
func (h *FindingsHandler) CreateJiraEpic(w http.ResponseWriter, r *http.Request) {
	orgID, _ := r.Context().Value(orgIDKey).(string)
	if orgID == "" {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "org context required"})
		return
	}

	if !h.jira.Enabled() {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{
			"error": "Jira integration not configured. Set JIRA_BASE_URL, JIRA_EMAIL, and JIRA_API_TOKEN.",
		})
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, epicCreateMaxBytes)
	var req CreateJiraEpicRequest
	if err := decodeJSON(r, &req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid request body or body too large (max 4KiB)"})
		return
	}

	if len(req.FindingIDs) == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "finding_ids must be a non-empty array"})
		return
	}
	if len(req.FindingIDs) > epicCreateMaxFindings {
		writeJSON(w, http.StatusBadRequest, map[string]string{
			"error": fmt.Sprintf("max %d finding IDs per request", epicCreateMaxFindings),
		})
		return
	}

	// De-duplicate request IDs while preserving caller-supplied order so the
	// response issue_keys array stays index-aligned with the unique inputs.
	seen := make(map[string]struct{}, len(req.FindingIDs))
	uniqueIDs := make([]string, 0, len(req.FindingIDs))
	for _, id := range req.FindingIDs {
		if id == "" {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "finding_ids must not contain empty strings"})
			return
		}
		if _, ok := seen[id]; ok {
			continue
		}
		seen[id] = struct{}{}
		uniqueIDs = append(uniqueIDs, id)
	}

	ctx, cancel := context.WithTimeout(r.Context(), 60*time.Second)
	defer cancel()

	type loaded struct {
		ID, RuleID, Severity, Message, Repository, FilePath, JiraIssueKey string
	}
	loadedByID := make(map[string]loaded, len(uniqueIDs))
	rows, err := h.db.Query(ctx,
		`SELECT id, rule_id, severity, message, repository, file_path,
		        COALESCE(jira_issue_key, '') AS jira_issue_key
		 FROM findings WHERE id = ANY($1) AND org_id = $2`,
		uniqueIDs, orgID,
	)
	if err != nil {
		h.log.Error("findings: CreateJiraEpic load failed", "error", err, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "query failed"})
		return
	}
	for rows.Next() {
		var f loaded
		if scanErr := rows.Scan(&f.ID, &f.RuleID, &f.Severity, &f.Message,
			&f.Repository, &f.FilePath, &f.JiraIssueKey); scanErr != nil {
			rows.Close()
			h.log.Error("findings: CreateJiraEpic scan failed", "error", scanErr, "org_id", orgID)
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "query failed"})
			return
		}
		loadedByID[f.ID] = f
	}
	rowsErr := rows.Err()
	rows.Close()
	if rowsErr != nil {
		h.log.Error("findings: CreateJiraEpic rows iteration error", "error", rowsErr, "org_id", orgID)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "query failed"})
		return
	}

	// 404 if any unique ID is missing from the org-scoped result set —
	// covers cross-tenant probing and stale IDs in a single response.
	if len(loadedByID) != len(uniqueIDs) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "one or more findings not found"})
		return
	}

	// Summarize the selection for the epic's summary + description.
	critical, high := 0, 0
	repoSet := make(map[string]struct{}, len(loadedByID))
	for _, f := range loadedByID {
		switch f.Severity {
		case "critical":
			critical++
		case "high":
			high++
		}
		repoSet[f.Repository] = struct{}{}
	}
	repoList := make([]string, 0, len(repoSet))
	for repo := range repoSet {
		repoList = append(repoList, repo)
	}
	sort.Strings(repoList)
	epicSummary := fmt.Sprintf(
		"[MetricGuard Sprint] %d findings across %d repos (%d critical, %d high)",
		len(loadedByID), len(repoList), critical, high,
	)
	epicDescription := fmt.Sprintf(
		"MetricGuard sprint epic — %d findings.\n\nRepositories: %s",
		len(loadedByID), strings.Join(repoList, ", "),
	)

	epicKey, err := h.jira.CreateEpic(epicSummary, epicDescription)
	if err != nil {
		// G1-08 mirror — log full upstream error internally, return a
		// fixed message so the customer's Jira topology never leaks.
		h.log.Error("failed to create Jira epic", "error", err, "org_id", orgID, "n_findings", len(loadedByID))
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": "Jira API call failed — check integration settings"})
		return
	}

	// Concurrently create child issues, bounded by epicCreateConcurrency.
	issueKeys := make([]string, len(uniqueIDs))
	sem := make(chan struct{}, epicCreateConcurrency)
	var wg sync.WaitGroup
	for i, id := range uniqueIDs {
		select {
		case <-ctx.Done():
			h.log.Warn("CreateJiraEpic context canceled before all children created",
				"epic_key", epicKey, "completed", i, "total", len(uniqueIDs), "org_id", orgID)
			goto wait
		default:
		}
		f := loadedByID[id]
		// Findings with an existing key are not re-ticketed; their
		// existing key is echoed so the caller has a complete mapping.
		if f.JiraIssueKey != "" {
			issueKeys[i] = f.JiraIssueKey
			continue
		}
		sem <- struct{}{}
		wg.Add(1)
		go func(idx int, finding loaded) {
			defer wg.Done()
			defer func() { <-sem }()
			childKey, cerr := h.jira.CreateIssueOfType(integration.CriticalFinding{
				RuleID:     finding.RuleID,
				Severity:   finding.Severity,
				Repository: finding.Repository,
				FilePath:   finding.FilePath,
				Message:    finding.Message,
			}, "Task", epicKey)
			if cerr != nil {
				h.log.Error("failed to create child Jira issue",
					"error", cerr, "finding_id", finding.ID, "epic_key", epicKey, "org_id", orgID)
				return
			}
			// Persist with the rank=10 empty-key guard so a concurrent
			// CreateJiraIssue cannot orphan this child silently.
			tag, uerr := h.db.Exec(ctx,
				`UPDATE findings SET jira_issue_key = $1
				 WHERE id = $2 AND org_id = $3
				   AND (jira_issue_key IS NULL OR jira_issue_key = '')`,
				childKey, finding.ID, orgID,
			)
			if uerr != nil {
				h.log.Error("failed to save child jira issue key",
					"error", uerr, "key", childKey, "finding_id", finding.ID, "org_id", orgID)
			} else if tag.RowsAffected() == 0 {
				h.log.Warn("epic child Jira issue orphaned by concurrent op",
					"orphan_key", childKey, "finding_id", finding.ID, "epic_key", epicKey, "org_id", orgID)
			}
			issueKeys[idx] = childKey
		}(i, f)
	}
wait:
	wg.Wait()

	h.log.Info("Jira epic created",
		"epic_key", epicKey, "issue_count", len(issueKeys), "org_id", orgID)

	writeJSON(w, http.StatusCreated, CreateJiraEpicResponse{
		EpicKey:   epicKey,
		IssueKeys: issueKeys,
	})
}
