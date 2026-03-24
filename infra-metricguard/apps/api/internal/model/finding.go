package model

import (
	"strings"
	"time"
)

// Finding represents an enriched finding parsed from SARIF + v3 engine output.
type Finding struct {
	ID                   string     `json:"id"`
	ReportID             string     `json:"report_id"`
	OrgID                string     `json:"org_id"`
	RuleID               string     `json:"rule_id"`
	Severity             string     `json:"severity"`
	Message              string     `json:"message"`
	Repository           string     `json:"repository"`
	FilePath             string     `json:"file_path"`
	StartLine            int        `json:"start_line"`
	EndLine              int        `json:"end_line"`

	// v3 Scorecard
	Confidence           float64    `json:"confidence"`
	IsTruePositive       *bool      `json:"is_true_positive"`
	EngineName           string     `json:"engine_name"`
	EngineVersion        string     `json:"engine_version"`
	DFATrace             any        `json:"dfa_trace,omitempty"`

	// Remediation
	CodeBefore           []string   `json:"code_before"`
	CodeAfter            []string   `json:"code_after"`
	RemediationHint      string     `json:"remediation_hint"`

	// FinOps
	EstimatedMonthlyCost float64    `json:"estimated_monthly_cost"`
	MetricCardinality    int        `json:"metric_cardinality"`

	// Status
	Status               string     `json:"status"`
	JiraIssueKey         string     `json:"jira_issue_key,omitempty"`

	CreatedAt            time.Time  `json:"created_at"`
	ResolvedAt           *time.Time `json:"resolved_at,omitempty"`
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
	ID                   string    `json:"id"`
	RuleID               string    `json:"rule_id"`
	Severity             string    `json:"severity"`
	Message              string    `json:"message"`
	Repository           string    `json:"repository"`
	FilePath             string    `json:"file_path"`
	Confidence           float64   `json:"confidence"`
	EstimatedMonthlyCost float64   `json:"estimated_monthly_cost"`
	Status               string    `json:"status"`
	CreatedAt            time.Time `json:"created_at"`
}

// CardinalityHotspot aggregates cardinality risk by repository.
type CardinalityHotspot struct {
	Repository        string  `json:"repository"`
	TotalFindings     int     `json:"total_findings"`
	CriticalCount     int     `json:"critical_count"`
	HighCount         int     `json:"high_count"`
	EstimatedCost     float64 `json:"estimated_cost"`
	TopCardinality    int     `json:"top_cardinality"`
}

// FinOpsOverview provides aggregate FinOps metrics for the dashboard.
type FinOpsOverview struct {
	TotalEstimatedCost    float64 `json:"total_estimated_cost"`
	PotentialSavings      float64 `json:"potential_savings"`
	ResolvedSavings       float64 `json:"resolved_savings"`
	OpenFindingsCount     int     `json:"open_findings_count"`
	ResolvedFindingsCount int     `json:"resolved_findings_count"`
	TotalScans            int     `json:"total_scans"`
}
