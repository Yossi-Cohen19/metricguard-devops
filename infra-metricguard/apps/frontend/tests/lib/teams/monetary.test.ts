import { describe, expect, it } from "vitest";
import type { OwnerTrendPoint, TeamSummary } from "@/lib/api";
import {
  aggregateTeamCostCoverage,
  resolvedTeamCostCoverage,
  selectTeamLeaderboard,
  teamCostCoverage,
  teamIsClean,
  trendPointCostCoverage,
} from "@/lib/teams/monetary";
import { costCoverageComplete } from "@/lib/findings/cost-state";
import type { ResolvedTeam } from "@/lib/teams/resolved";

function team(overrides: Partial<TeamSummary> = {}): TeamSummary {
  return {
    name: "team-a",
    display_name: "Team A",
    total_findings: 2,
    critical_count: 0,
    high_count: 0,
    estimated_cost: 400,
    cost_withheld_count: 0,
    cost_unknown_count: 0,
    top_repository: "service-a",
    ...overrides,
  };
}

describe("teams monetary coverage", () => {
  it("derives a complete positive stated subtotal", () => {
    expect(teamCostCoverage(team())).toEqual({
      knownTotal: 400,
      knownCount: 2,
      withheldCount: 0,
      unknownCount: 0,
      totalCount: 2,
    });
  });

  it("preserves authoritative withheld markers while dropping a stale positive subtotal", () => {
    expect(
      teamCostCoverage(team({
        estimated_cost: 999,
        cost_withheld_count: 2,
      })),
    ).toEqual({
      knownTotal: 0,
      knownCount: 0,
      withheldCount: 2,
      unknownCount: 0,
      totalCount: 2,
    });
  });

  it("fails missing and malformed marker pairs unavailable", () => {
    const missing = teamCostCoverage(team({
      cost_withheld_count: undefined,
      cost_unknown_count: undefined,
    }));
    const malformed = teamCostCoverage(team({ cost_withheld_count: -1 }));
    expect(missing.knownCount).toBe(0);
    expect(missing.unknownCount).toBe(2);
    expect(malformed.knownCount).toBe(0);
    expect(malformed.unknownCount).toBe(2);
  });

  it("does not leak unavailable stale subtotals into a mixed aggregate", () => {
    const coverage = aggregateTeamCostCoverage([
      team({ name: "known", estimated_cost: 400 }),
      team({
        name: "legacy",
        estimated_cost: 999,
        cost_withheld_count: undefined,
        cost_unknown_count: undefined,
      }),
    ]);
    expect(coverage.knownTotal).toBe(400);
    expect(coverage.knownCount).toBe(2);
    expect(coverage.unknownCount).toBe(2);
  });

  it("requires zero findings and complete markers for a clean team", () => {
    expect(teamIsClean(team({ estimated_cost: 0, total_findings: 2 }))).toBe(false);
    expect(teamIsClean(team({ estimated_cost: 0, total_findings: 0 }))).toBe(true);
    expect(
      teamIsClean(team({
        estimated_cost: 0,
        total_findings: 0,
        cost_withheld_count: undefined,
      })),
    ).toBe(false);
  });

  it("selects one known-subtotal podium and returns its exact complement", () => {
    const teams = [
      team({ name: "complete", display_name: "Complete", estimated_cost: 500 }),
      team({
        name: "partial",
        display_name: "Partial",
        estimated_cost: 300,
        cost_unknown_count: 1,
      }),
      team({ name: "active-zero", display_name: "Active Zero", estimated_cost: 0 }),
      team({
        name: "withheld",
        display_name: "Withheld",
        estimated_cost: 900,
        cost_withheld_count: 2,
      }),
    ];
    const selection = selectTeamLeaderboard(teams);
    expect(selection.podiumTeams.map((row) => row.name)).toEqual(["complete", "partial"]);
    expect(selection.tableTeams.map((row) => row.name)).toEqual(["active-zero", "withheld"]);
    expect([
      ...selection.podiumTeams.map((row) => row.name),
      ...selection.tableTeams.map((row) => row.name),
    ].sort()).toEqual(teams.map((row) => row.name).sort());
    expect(selection.rankByName.get("partial")).toBe(2);
    expect(selection.rankByName.has("withheld")).toBe(false);
    expect(selection.rankingUsesKnownSubtotals).toBe(true);
  });

  it("qualifies every monetary rank when any input team has unavailable cost", () => {
    const selection = selectTeamLeaderboard([
      team({ name: "first", estimated_cost: 600 }),
      team({ name: "second", estimated_cost: 500 }),
      team({ name: "third", estimated_cost: 400 }),
      team({
        name: "unavailable",
        estimated_cost: 900,
        cost_withheld_count: 2,
      }),
    ]);

    expect(selection.podiumTeams.map((row) => row.name)).toEqual(["first", "second", "third"]);
    expect(selection.rankingUsesKnownSubtotals).toBe(true);
  });

  it("distinguishes a true padded zero trend point from an unavailable week", () => {
    const padded: OwnerTrendPoint = {
      week_start: "2026-08-03",
      cost: 0,
      finding_count: 0,
      cost_withheld_count: 0,
      cost_unknown_count: 0,
    };
    const unavailable: OwnerTrendPoint = {
      week_start: "2026-08-10",
      cost: 200,
      finding_count: 1,
      cost_withheld_count: 1,
      cost_unknown_count: 0,
    };
    expect(costCoverageComplete(trendPointCostCoverage(padded))).toBe(true);
    expect(trendPointCostCoverage(unavailable)).toMatchObject({
      knownTotal: 0,
      knownCount: 0,
      withheldCount: 1,
    });
  });

  it("uses findings_closed as the resolved aggregate population", () => {
    const resolved: ResolvedTeam = {
      name: "resolved",
      display_name: "Resolved",
      resolved_cost_per_month: 200,
      cost_withheld_count: 1,
      cost_unknown_count: 0,
      findings_closed: 3,
      median_days_to_fix: 2,
    };
    expect(resolvedTeamCostCoverage(resolved)).toEqual({
      knownTotal: 200,
      knownCount: 2,
      withheldCount: 1,
      unknownCount: 0,
      totalCount: 3,
    });
  });
});
