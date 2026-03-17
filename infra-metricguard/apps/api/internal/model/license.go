package model

import "time"

// License represents a PRO license key record.
type License struct {
	ID        string    `json:"id"`
	Key       string    `json:"key"`
	OrgID     string    `json:"org_id"`
	Tier      string    `json:"tier"`
	ExpiresAt time.Time `json:"expires_at"`
	Active    bool      `json:"active"`
	CreatedAt time.Time `json:"created_at"`
}

// LicenseValidationRequest is the payload from the CLI.
type LicenseValidationRequest struct {
	LicenseKey string `json:"license_key"`
}

// LicenseValidationResponse is returned to the CLI.
type LicenseValidationResponse struct {
	Valid     bool   `json:"valid"`
	Tier     string `json:"tier,omitempty"`
	OrgID    string `json:"org_id,omitempty"`
	Message  string `json:"message,omitempty"`
}
