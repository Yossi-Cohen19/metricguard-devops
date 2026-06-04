// Frozen sample team data used by the /preview/teams marketing-preview page
// and by the Playwright e2e video-artifact spec (Plan 4 Phase 2 Task 8.8).
//
// Why a separate fixture file:
//  - The preview page is a Server Component with NO API calls; this fixture
//    is the deterministic source it renders.
//  - The Task 8.8 sweep video artifact needs a reproducible podium ordering
//    across CI runs — hard-coded numbers give us that.
//  - PodiumHero only renders teams with estimated_cost > 0, so the rank-1
//    underline sweep target (data-testid="podium-rank-1-sweep") is
//    guaranteed by the @platform-team row below.
//
// Keep this in sync with the inline 6-row sample data in
// src/app/preview/teams/page.tsx (the cards-grid section). If you change
// numbers, update both.
import type { TeamSummary } from "@/lib/api";

export const demoTeams: TeamSummary[] = [
  {
    name: "@platform-team",
    display_name: "Platform Team",
    total_findings: 12,
    critical_count: 3,
    high_count: 5,
    estimated_cost: 2840,
    top_repository: "billing-service",
  },
  {
    name: "@data-eng",
    display_name: "Data Engineering",
    total_findings: 8,
    critical_count: 2,
    high_count: 4,
    estimated_cost: 1960,
    top_repository: "data-pipeline",
  },
  {
    name: "@backend",
    display_name: "Backend",
    total_findings: 6,
    critical_count: 1,
    high_count: 3,
    estimated_cost: 1120,
    top_repository: "api-gateway",
  },
  {
    name: "@frontend",
    display_name: "Frontend",
    total_findings: 3,
    critical_count: 0,
    high_count: 2,
    estimated_cost: 480,
    top_repository: "dashboard-app",
  },
  {
    name: "@devops",
    display_name: "DevOps",
    total_findings: 1,
    critical_count: 0,
    high_count: 0,
    estimated_cost: 120,
    top_repository: "infra-configs",
  },
  {
    name: "@ml-team",
    display_name: "ML Team",
    total_findings: 0,
    critical_count: 0,
    high_count: 0,
    estimated_cost: 0,
    top_repository: "",
  },
];
