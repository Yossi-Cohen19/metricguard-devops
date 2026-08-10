package model

import (
	"encoding/json"
	"strings"
	"time"
)

// Finding represents an enriched finding parsed from SARIF + v3 engine output.
type Finding struct {
	ID          string `json:"id"`
	ReportID    string `json:"report_id"`
	OrgID       string `json:"org_id"`
	RuleID      string `json:"rule_id"`
	Severity    string `json:"severity"`
	Message     string `json:"message"`
	Repository  string `json:"repository"`
	FilePath    string `json:"file_path"`
	StartLine   int    `json:"start_line"`
	EndLine     int    `json:"end_line"`
	CodeSnippet string `json:"code_snippet,omitempty"`

	// v3 Scorecard
	Confidence     float64 `json:"confidence"`
	IsTruePositive *bool   `json:"is_true_positive"`
	EngineName     string  `json:"engine_name"`
	EngineVersion  string  `json:"engine_version"`
	EngineCommit   string  `json:"engine_commit,omitempty"`
	DFATrace       any     `json:"dfa_trace,omitempty"`

	// Remediation
	CodeBefore      []string `json:"code_before"`
	CodeAfter       []string `json:"code_after"`
	RemediationHint string   `json:"remediation_hint"`
	// rank=49: scanner-emitted ROI hint (low|medium|high). Empty when
	// the scanner did not declare one; the dashboard treats absent / unknown
	// values as 'medium' for Quick Wins ranking.
	FixEffort string `json:"fix_effort,omitempty"`

	// FinOps
	EstimatedMonthlyCost float64 `json:"estimated_monthly_cost"`
	// CostWithheld records that the producer deliberately WITHHELD the cost
	// estimate for this finding (SARIF ``estimated_monthly_cost: null``).
	// EstimatedMonthlyCost is 0 in that case because the column is NOT NULL,
	// so without this flag a withheld estimate is indistinguishable from a
	// finding genuinely priced at $0.
	// Pointer preserves migration 047's three-state read contract: true means
	// withheld, false means explicitly priced (including a real $0), and nil
	// means a historical row whose producer never stated either condition.
	// No omitempty: downstream consumers must always see the state explicitly.
	CostWithheld *bool `json:"cost_withheld"`
	// Series/cardinality are nullable pointers WITHOUT omitempty: a withheld
	// estimate serializes as an explicit JSON null so consumers can tell
	// "withheld" (null) from "measured zero" (0). Rows ingested before
	// migration 049 keep their stored 0.
	MetricCardinality          *int64  `json:"metric_cardinality"`
	AssumedCardinality         *int64  `json:"assumed_cardinality"`
	ImpactCardinalityArchetype string  `json:"impact_cardinality_archetype,omitempty"`
	ImpactAssumptionSource     string  `json:"impact_assumption_source,omitempty"`
	ImpactCardinalitySource    string  `json:"impact_cardinality_source,omitempty"`
	ImpactPlatform             string  `json:"impact_platform,omitempty"`
	ImpactUnitPriceUSD         float64 `json:"impact_unit_price_usd,omitempty"`
	ImpactPricingSource        string  `json:"impact_pricing_source,omitempty"`
	ImpactPricingModel         string  `json:"impact_pricing_model,omitempty"`
	ImpactRiskDescription      string  `json:"impact_risk_description,omitempty"`

	// Status
	Status       string `json:"status"`
	JiraIssueKey string `json:"jira_issue_key,omitempty"`

	// Enterprise fields
	Fingerprint       string `json:"fingerprint,omitempty"`
	Owner             string `json:"owner,omitempty"`
	SuppressionReason string `json:"suppression_reason,omitempty"`
	LabelName         string `json:"label_name,omitempty"`
	MetricName        string `json:"metric_name,omitempty"`
	ScanTier          string `json:"scan_tier,omitempty"`
	Category          string `json:"category,omitempty"`

	// D2.3/D2.4: final classification + Sprint-12 structured evidence. These
	// carry the scanner's verdict and proof through to the dashboard detail view
	// (matched gate, SSA sink, inter-procedural taint path, API contract hint,
	// cardinality class, and the full structured evidence blob).
	Classification   string          `json:"classification,omitempty"`
	SSASink          string          `json:"ssa_sink,omitempty"`
	MatchedGate      string          `json:"matched_gate,omitempty"`
	APIHint          string          `json:"api_hint,omitempty"`
	CardinalityClass string          `json:"cardinality_class,omitempty"`
	EngineConfidence string          `json:"engine_confidence,omitempty"`
	WhyRisky         string          `json:"why_risky,omitempty"`
	TaintPath        json.RawMessage `json:"taint_path,omitempty"`
	Evidence         json.RawMessage `json:"evidence,omitempty"`

	// Wave-2 LCFL (Live Cardinality Feedback Loop) sidecars — populated
	// by the scanner's Step 5i pass and uploaded via SARIF
	// properties.metricguard.lcfl.*. All four are nullable in the DB so
	// pre-Wave-2 rows read as nil/empty. Plan ref:
	// prompts/post_r923/wave2/wave2_lcfl_claude_prompt.md §3 Item 8.
	ObservedCardinality *int64 `json:"observed_cardinality,omitempty"`
	ObservedWindow      string `json:"observed_window,omitempty"`
	ObservedProvider    string `json:"observed_provider,omitempty"`
	LCFLStatus          string `json:"lcfl_status,omitempty"`

	CreatedAt  time.Time  `json:"created_at"`
	ResolvedAt *time.Time `json:"resolved_at,omitempty"`
}

// SplitLines splits a multi-line string by newlines into a string slice.
// Use this when populating CodeBefore/CodeAfter from a database text column.
func SplitLines(s string) []string {
	if s == "" {
		return []string{}
	}
	return strings.Split(s, "\n")
}

// FindingSummary is a lightweight projection for list views.
type FindingSummary struct {
	ID                   string  `json:"id"`
	RuleID               string  `json:"rule_id"`
	Severity             string  `json:"severity"`
	Message              string  `json:"message"`
	Repository           string  `json:"repository"`
	FilePath             string  `json:"file_path"`
	StartLine            int     `json:"start_line"`
	EndLine              int     `json:"end_line"`
	CodeSnippet          string  `json:"code_snippet,omitempty"`
	Confidence           float64 `json:"confidence"`
	EstimatedMonthlyCost float64 `json:"estimated_monthly_cost"`
	// Same explicit three-state contract as Finding.CostWithheld.
	CostWithheld *bool `json:"cost_withheld"`
	// Nullable, no omitempty: withheld = explicit JSON null, distinct from 0.
	MetricCardinality          *int64    `json:"metric_cardinality"`
	AssumedCardinality         *int64    `json:"assumed_cardinality"`
	ImpactCardinalityArchetype string    `json:"impact_cardinality_archetype,omitempty"`
	ImpactAssumptionSource     string    `json:"impact_assumption_source,omitempty"`
	ImpactCardinalitySource    string    `json:"impact_cardinality_source,omitempty"`
	ImpactPlatform             string    `json:"impact_platform,omitempty"`
	ImpactUnitPriceUSD         float64   `json:"impact_unit_price_usd,omitempty"`
	ImpactPricingSource        string    `json:"impact_pricing_source,omitempty"`
	ImpactPricingModel         string    `json:"impact_pricing_model,omitempty"`
	Status                     string    `json:"status"`
	Owner                      string    `json:"owner,omitempty"`
	Fingerprint                string    `json:"fingerprint,omitempty"`
	LabelName                  string    `json:"label_name,omitempty"`
	MetricName                 string    `json:"metric_name,omitempty"`
	Category                   string    `json:"category,omitempty"`
	Classification             string    `json:"classification,omitempty"` // R934 SSA evidence denorm
	SSASink                    string    `json:"ssa_sink,omitempty"`       // R934 SSA evidence denorm
	FixEffort                  string    `json:"fix_effort,omitempty"`     // rank=49 Quick Wins ROI bucket
	ObservedCardinality        *int64    `json:"observed_cardinality,omitempty"`
	ObservedWindow             string    `json:"observed_window,omitempty"`
	ObservedProvider           string    `json:"observed_provider,omitempty"`
	LCFLStatus                 string    `json:"lcfl_status,omitempty"`
	CreatedAt                  time.Time `json:"created_at"`
}

// TimelinePoint represents a data point for the FinOps debt timeline chart.
type TimelinePoint struct {
	Date                  string  `json:"date"` // "2026-03-27"
	TotalCost             float64 `json:"total_cost"`
	OpenFindings          int     `json:"open_findings"`
	OpenCostWithheldCount int     `json:"open_cost_withheld_count"`
	OpenCostUnknownCount  int     `json:"open_cost_unknown_count"`
	ResolvedFindings      int     `json:"resolved_findings"`
	SuppressedCount       int     `json:"suppressed_count"`
}

// RepositoryCost aggregates cost data per repository.
type RepositoryCost struct {
	Repository        string  `json:"repository"`
	TotalCost         float64 `json:"total_cost"`
	CostWithheldCount int     `json:"cost_withheld_count"`
	CostUnknownCount  int     `json:"cost_unknown_count"`
	FindingCount      int     `json:"finding_count"`
	CriticalCount     int     `json:"critical_count"`
	HighCount         int     `json:"high_count"`
}

// BulkUpdateRequest is the payload for bulk status updates.
type BulkUpdateRequest struct {
	FindingIDs []string `json:"finding_ids"`
	Status     string   `json:"status"`
	Reason     string   `json:"reason,omitempty"` // for suppressions
}

// CardinalityHotspot aggregates cardinality risk by repository.
type CardinalityHotspot struct {
	Repository        string  `json:"repository"`
	TotalFindings     int     `json:"total_findings"`
	CriticalCount     int     `json:"critical_count"`
	HighCount         int     `json:"high_count"`
	EstimatedCost     float64 `json:"estimated_cost"`
	CostWithheldCount int     `json:"cost_withheld_count"`
	CostUnknownCount  int     `json:"cost_unknown_count"`
	TopCardinality    *int64  `json:"top_cardinality"`
}

// FinOpsOverview provides aggregate FinOps metrics for the dashboard.
type FinOpsOverview struct {
	TotalEstimatedCost    float64 `json:"total_estimated_cost"`
	PotentialSavings      float64 `json:"potential_savings"`
	ResolvedSavings       float64 `json:"resolved_savings"`
	OpenFindingsCount     int     `json:"open_findings_count"`
	ResolvedFindingsCount int     `json:"resolved_findings_count"`
	SuppressedCount       int     `json:"suppressed_count"`
	// Coverage markers for the cost aggregates above: open findings whose
	// cost is explicitly withheld (cost_withheld IS TRUE) and whose
	// withholding state is unknown (NULL, pre-047 or legacy producers).
	// Both populations are EXCLUDED from the cost sums, so a caller must
	// not present TotalEstimatedCost as complete — or celebrate a
	// zero-cost posture — while either count is non-zero.
	OpenCostWithheldCount int `json:"open_cost_withheld_count"`
	OpenCostUnknownCount  int `json:"open_cost_unknown_count"`
	TotalScans            int `json:"total_scans"`
	// rank=49: rolling 30-day scan count, handler-derived per request (no
	// materialized view). Drives the credits/_data.ts runway upsell ("you've
	// run N scans this month") and the burn-rate card on /overview.
	Scans30d         int     `json:"scans_30d"`
	TeamCount        int     `json:"team_count"`
	PolicyPassRate   float64 `json:"policy_pass_rate"`  // 0.0-1.0
	BaselineCoverage int     `json:"baseline_coverage"` // repos with baselines
}
