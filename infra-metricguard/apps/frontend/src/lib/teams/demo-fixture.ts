// Frozen sample team data used by the /preview/teams marketing-preview page
// and by the Playwright e2e specs (Plan 4 Phase 2 Task 8.8 sweep video +
// Plan 4 Phase 3 Task 8.10 preview-parity audit).
//
// Why a separate fixture file:
//  - The preview page is a Server Component with NO API calls; this fixture
//    is the deterministic source it renders.
//  - The Task 8.8 sweep video artifact + Task 8.10 parity spec both need a
//    reproducible podium ordering across CI runs — hard-coded numbers give
//    us that.
//  - The shared leaderboard selection ranks positive known subtotals, so the
//    rank-1 underline sweep target (data-testid="podium-rank-1-sweep") is
//    guaranteed by the explicitly stated @platform-team row below.
//
// Task 8.10 adds demoPreviousTeams + demoResolved so the populated branch
// of /teams can be mounted in /preview/teams with DeltaChips visible and
// the Wall of Fame populated (not empty-teaching state).
import type { TeamSummary } from "@/lib/api";
import type { ResolvedTeam } from "@/lib/teams/resolved";

export const demoTeams: TeamSummary[] = [
  {
    name: "@platform-team",
    display_name: "Platform Team",
    total_findings: 12,
    critical_count: 3,
    high_count: 5,
    estimated_cost: 2840,
    cost_withheld_count: 0,
    cost_unknown_count: 0,
    top_repository: "payments-ledger",
  },
  {
    name: "@data-eng",
    display_name: "Data Engineering",
    total_findings: 8,
    critical_count: 2,
    high_count: 4,
    estimated_cost: 1960,
    cost_withheld_count: 0,
    cost_unknown_count: 0,
    top_repository: "telemetry-ingest",
  },
  {
    name: "@backend",
    display_name: "Backend",
    total_findings: 6,
    critical_count: 1,
    high_count: 3,
    estimated_cost: 1120,
    cost_withheld_count: 0,
    cost_unknown_count: 0,
    top_repository: "edge-router",
  },
  {
    name: "@frontend",
    display_name: "Frontend",
    total_findings: 3,
    critical_count: 0,
    high_count: 2,
    estimated_cost: 480,
    cost_withheld_count: 0,
    cost_unknown_count: 0,
    top_repository: "dashboard-app",
  },
  {
    name: "@devops",
    display_name: "DevOps",
    total_findings: 1,
    critical_count: 0,
    high_count: 0,
    estimated_cost: 120,
    cost_withheld_count: 0,
    cost_unknown_count: 0,
    top_repository: "infra-configs",
  },
  {
    name: "@ml-team",
    display_name: "ML Team",
    total_findings: 0,
    critical_count: 0,
    high_count: 0,
    estimated_cost: 0,
    cost_withheld_count: 0,
    cost_unknown_count: 0,
    top_repository: "",
  },
];

// Plan 4 Phase 3 Task 8.10 — previous-period snapshot so the populated
// branch's DeltaChips (TeamsKpiStrip + TeamsTable WoW columns) render
// realistic week-over-week deltas. Numbers are tuned so:
//   - Platform team's debt grew (+10%): debt-growth chip
//   - Data Engineering held (~0%): "—" / quiet chip
//   - Backend shrunk (-10%): debt-reduction chip
//   - Frontend halved (positive trend)
//   - DevOps stayed clean
//   - ML stayed clean (no prior row needed but parity-safe)
export const demoPreviousTeams: TeamSummary[] = [
  { name: "@platform-team", display_name: "Platform Team", total_findings: 11, critical_count: 3, high_count: 4, estimated_cost: 2580, cost_withheld_count: 0, cost_unknown_count: 0, top_repository: "payments-ledger" },
  { name: "@data-eng",      display_name: "Data Engineering", total_findings: 8, critical_count: 2, high_count: 4, estimated_cost: 1960, cost_withheld_count: 0, cost_unknown_count: 0, top_repository: "telemetry-ingest" },
  { name: "@backend",       display_name: "Backend",        total_findings: 7, critical_count: 1, high_count: 4, estimated_cost: 1240, cost_withheld_count: 0, cost_unknown_count: 0, top_repository: "edge-router" },
  { name: "@frontend",      display_name: "Frontend",       total_findings: 6, critical_count: 1, high_count: 3, estimated_cost: 960, cost_withheld_count: 0, cost_unknown_count: 0, top_repository: "dashboard-app" },
  { name: "@devops",        display_name: "DevOps",         total_findings: 1, critical_count: 0, high_count: 0, estimated_cost: 120, cost_withheld_count: 0, cost_unknown_count: 0, top_repository: "infra-configs" },
  { name: "@ml-team",       display_name: "ML Team",        total_findings: 0, critical_count: 0, high_count: 0, estimated_cost: 0, cost_withheld_count: 0, cost_unknown_count: 0, top_repository: "" },
];

// Wall of Fame demo data — three teams with realistic prior monthly estimates and
// median time-to-fix that exercises the populated branch end-to-end.
export const demoResolved: ResolvedTeam[] = [
  { name: "@payments",     display_name: "Payments",         resolved_cost_per_month: 2400, cost_withheld_count: 0, cost_unknown_count: 0, findings_closed: 6, median_days_to_fix: 4 },
  { name: "@platform-team", display_name: "Platform Team",   resolved_cost_per_month: 1200, cost_withheld_count: 0, cost_unknown_count: 0, findings_closed: 4, median_days_to_fix: 6 },
  { name: "@backend",      display_name: "Backend",          resolved_cost_per_month: 480, cost_withheld_count: 0, cost_unknown_count: 0, findings_closed: 3, median_days_to_fix: 9 },
];
