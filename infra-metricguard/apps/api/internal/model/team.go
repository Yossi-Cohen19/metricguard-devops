package model

import "time"

// Team represents a CODEOWNERS team, auto-upserted during SARIF parsing.
type Team struct {
	ID          string    `json:"id"`
	OrgID       string    `json:"org_id"`
	Name        string    `json:"name"`         // "@platform-team"
	DisplayName string    `json:"display_name"`  // "Platform Team"
	CreatedAt   time.Time `json:"created_at"`
}

// TeamSummary is a projection for the CODEOWNERS leaderboard.
type TeamSummary struct {
	Name              string  `json:"name"`
	DisplayName       string  `json:"display_name"`
	TotalFindings     int     `json:"total_findings"`
	CriticalCount     int     `json:"critical_count"`
	HighCount         int     `json:"high_count"`
	EstimatedCost     float64 `json:"estimated_cost"`
	TopRepository     string  `json:"top_repository"`
}
