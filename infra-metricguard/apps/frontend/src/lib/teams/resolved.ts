// Pure derivation helper for Wall of Fame data.
// SaaS endpoint to come later (Spec 2 §5.2(b) notes: uses existing
// resolved_findings + estimated_monthly_cost data — no schema change).
// For now we expose a stable shape so the RSC can compile against a real
// type even when the data source is a temporary fixture.

export interface ResolvedTeam {
  name: string;
  display_name: string;
  resolved_cost_per_month: number; // sum of estimated_monthly_cost across closed findings in window
  findings_closed: number;
  median_days_to_fix: number;
}

export function rankResolved(teams: ResolvedTeam[]): ResolvedTeam[] {
  return [...teams].sort((a, b) => b.resolved_cost_per_month - a.resolved_cost_per_month);
}
