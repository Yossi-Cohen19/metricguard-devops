package model

import "time"

// Baseline stores a set of finding fingerprints for suppression.
type Baseline struct {
	ID           string    `json:"id"`
	OrgID        string    `json:"org_id"`
	Repository   string    `json:"repository"`
	Branch       string    `json:"branch"`
	Fingerprints []string  `json:"fingerprints"`
	CreatedAt    time.Time `json:"created_at"`
}

// BaselineUploadRequest is the payload for uploading a baseline.
type BaselineUploadRequest struct {
	Repository   string   `json:"repository"`
	Branch       string   `json:"branch"`
	Fingerprints []string `json:"fingerprints"`
}
