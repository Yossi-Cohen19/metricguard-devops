package model

import "time"

// SARIFReport represents a stored SARIF report record.
type SARIFReport struct {
	ID         string    `json:"id"`
	OrgID      string    `json:"org_id"`
	Repository string    `json:"repository"`
	CommitSHA  string    `json:"commit_sha"`
	Branch     string    `json:"branch"`
	ToolName   string    `json:"tool_name"`
	RawReport  []byte    `json:"-"`
	CreatedAt  time.Time `json:"created_at"`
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
