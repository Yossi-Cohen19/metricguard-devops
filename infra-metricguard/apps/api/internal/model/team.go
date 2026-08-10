package model

import "time"

// Team represents a CODEOWNERS team, auto-upserted during SARIF parsing.
type Team struct {
	ID          string    `json:"id"`
	OrgID       string    `json:"org_id"`
	Name        string    `json:"name"`         // "@platform-team"
	DisplayName string    `json:"display_name"` // "Platform Team"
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
	CostWithheldCount int     `json:"cost_withheld_count"`
	CostUnknownCount  int     `json:"cost_unknown_count"`
	TopRepository     string  `json:"top_repository"`
}

// ResolvedTeamSummary is a projection for the /teams Wall of Fame card.
// Plan 4 Phase 2 Task 8.9 — owners ranked by SUM(estimated_monthly_cost)
// over RESOLVED findings in the lookback window, with median_days_to_fix
// computed via percentile_cont(0.5) WITHIN GROUP for the per-team median.
// Field names mirror the frontend's `ResolvedTeam` interface so the JSON
// envelope deserializes verbatim.
type ResolvedTeamSummary struct {
	Name                 string  `json:"name"`
	DisplayName          string  `json:"display_name"`
	ResolvedCostPerMonth float64 `json:"resolved_cost_per_month"`
	CostWithheldCount    int     `json:"cost_withheld_count"`
	CostUnknownCount     int     `json:"cost_unknown_count"`
	FindingsClosed       int     `json:"findings_closed"`
	MedianDaysToFix      float64 `json:"median_days_to_fix"`
}
