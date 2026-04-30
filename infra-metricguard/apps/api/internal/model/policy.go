package model

import "time"

// PolicyResult stores the evaluation result of a policy against a scan.
type PolicyResult struct {
	ID          string    `json:"id"`
	ReportID    string    `json:"report_id"`
	OrgID       string    `json:"org_id"`
	PolicyHash  string    `json:"policy_hash"`
	Passed      bool      `json:"passed"`
	Violations  any       `json:"violations"` // JSON array of violation objects
	EvaluatedAt time.Time `json:"evaluated_at"`
}

// PolicyViolation represents a single policy violation within a scan.
type PolicyViolation struct {
	Rule       string `json:"rule"`
	Message    string `json:"message"`
	Scope      string `json:"scope,omitempty"`       // path or team scope
	Threshold  string `json:"threshold,omitempty"`
	Actual     string `json:"actual,omitempty"`
}

// PolicyUploadRequest is the payload from the CLI after evaluating
// metricguard-policy.yml against a scan.
type PolicyUploadRequest struct {
	ReportID   string            `json:"report_id"`              // SARIF report ID returned from /sarif/upload
	PolicyHash string            `json:"policy_hash,omitempty"`  // SHA256 of policy YAML
	Passed     bool              `json:"passed"`
	Violations []PolicyViolation `json:"violations"`
}
