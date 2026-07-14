package model

import "time"

// ReportParseState is the sanitized, customer-visible outcome of synchronous
// finding extraction. Internal parser errors are never stored in this field.
type ReportParseState string

const (
	ReportParseStateClean          ReportParseState = "clean"
	ReportParseStateFindings       ReportParseState = "findings"
	ReportParseStateNeedsAttention ReportParseState = "needs_attention"
)

// SARIFReport represents a stored SARIF report record.
type SARIFReport struct {
	ID         string           `json:"id"`
	OrgID      string           `json:"org_id"`
	Repository string           `json:"repository"`
	CommitSHA  string           `json:"commit_sha"`
	Branch     string           `json:"branch"`
	ToolName   string           `json:"tool_name"`
	RawReport  []byte           `json:"-"`
	ParseState ReportParseState `json:"parse_state"`
	CreatedAt  time.Time        `json:"created_at"`
}

// RecentReportSummary is the customer-safe report receipt used by the
// dashboard. It intentionally excludes org_id, raw report data, parser errors,
// upload receipts, and unvalidated Git metadata.
type RecentReportSummary struct {
	ID           string           `json:"id"`
	Repository   string           `json:"repository,omitempty"`
	CommitSHA    string           `json:"commit_sha,omitempty"`
	Branch       string           `json:"branch,omitempty"`
	ReceivedAt   time.Time        `json:"received_at"`
	FindingCount int              `json:"finding_count"`
	ParseState   ReportParseState `json:"parse_state"`
}

// RecentReportsResponse is the bounded recent-report list response.
type RecentReportsResponse struct {
	Reports []RecentReportSummary `json:"reports"`
}

// SARIFUploadRequest is the payload from the CLI.
type SARIFUploadRequest struct {
	Repository string `json:"repository"`
	CommitSHA  string `json:"commit_sha"`
	Branch     string `json:"branch"`
	ToolName   string `json:"tool_name"`
	Report     any    `json:"report"`
}

// SARIFUploadResponse is returned to the CLI.
type SARIFUploadResponse struct {
	ID      string `json:"id"`
	Message string `json:"message"`
}
