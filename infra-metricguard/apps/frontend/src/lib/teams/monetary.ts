import type { OwnerTrendPoint, TeamSummary } from "@/lib/api";
import {
  aggregateCostCoverage,
  costCoverageComplete,
  type CostCoverage,
} from "@/lib/findings/cost-state";
import type { ResolvedTeam } from "@/lib/teams/resolved";

function validCount(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function aggregateRowCoverage(
  knownTotal: number,
  totalCount: unknown,
  withheldCount: unknown,
  unknownCount: unknown,
): CostCoverage {
  const markersValid =
    validCount(totalCount) &&
    validCount(withheldCount) &&
    validCount(unknownCount) &&
    withheldCount + unknownCount <= totalCount &&
    Number.isFinite(knownTotal) &&
    knownTotal >= 0;
  const knownCount = markersValid ? totalCount - withheldCount - unknownCount : 0;
  // The marker population is authoritative. A stale positive subtotal with
  // zero stated rows must never leak, but it also must not erase whether the
  // unavailable rows were explicitly withheld versus unknown.
  const normalizedKnownTotal = markersValid && knownCount === 0 ? 0 : knownTotal;

  return aggregateCostCoverage({
    knownTotal: normalizedKnownTotal,
    // Team aggregates require the additive marker pair even for a zero-row
    // response. Force a non-empty unknown population when either marker is
    // absent or malformed so legacy payloads cannot look clean by omission.
    totalCount: markersValid ? totalCount : Math.max(validCount(totalCount) ? totalCount : 0, 1),
    withheldCount: markersValid ? withheldCount : undefined,
    unknownCount: markersValid ? unknownCount : undefined,
  });
}

export function teamCostCoverage(team: TeamSummary): CostCoverage {
  return aggregateRowCoverage(
    team.estimated_cost,
    team.total_findings,
    team.cost_withheld_count,
    team.cost_unknown_count,
  );
}

export function resolvedTeamCostCoverage(team: ResolvedTeam): CostCoverage {
  return aggregateRowCoverage(
    team.resolved_cost_per_month,
    team.findings_closed,
    team.cost_withheld_count,
    team.cost_unknown_count,
  );
}

export function trendPointCostCoverage(point: OwnerTrendPoint): CostCoverage {
  return aggregateRowCoverage(
    point.cost,
    point.finding_count,
    point.cost_withheld_count,
    point.cost_unknown_count,
  );
}

export function combineCostCoverages(coverages: ReadonlyArray<CostCoverage>): CostCoverage {
  return aggregateCostCoverage({
    knownTotal: coverages.reduce(
      (sum, coverage) =>
        sum + (coverage.knownCount > 0 || costCoverageComplete(coverage) ? coverage.knownTotal : 0),
      0,
    ),
    knownCount: coverages.reduce((sum, coverage) => sum + coverage.knownCount, 0),
    totalCount: coverages.reduce((sum, coverage) => sum + coverage.totalCount, 0),
    withheldCount: coverages.reduce((sum, coverage) => sum + coverage.withheldCount, 0),
    unknownCount: coverages.reduce((sum, coverage) => sum + coverage.unknownCount, 0),
  });
}

export function aggregateTeamCostCoverage(teams: ReadonlyArray<TeamSummary>): CostCoverage {
  return combineCostCoverages(teams.map(teamCostCoverage));
}

export function aggregateTrendCostCoverage(
  points: ReadonlyArray<OwnerTrendPoint>,
): CostCoverage {
  return combineCostCoverages(points.map(trendPointCostCoverage));
}

export function teamIsClean(team: TeamSummary): boolean {
  return team.total_findings === 0 && costCoverageComplete(teamCostCoverage(team));
}

export function teamHasMonetaryRank(team: TeamSummary): boolean {
  const coverage = teamCostCoverage(team);
  return coverage.knownCount > 0 && coverage.knownTotal > 0;
}

export interface TeamLeaderboardSelection {
  podiumTeams: TeamSummary[];
  tableTeams: TeamSummary[];
  rankByName: Map<string, number>;
  rankingUsesKnownSubtotals: boolean;
}

/**
 * One partition for every Teams renderer. The podium receives up to three
 * positive known subtotals; the table receives the exact complement. Every
 * monetary rank is therefore a rank of the stated-known subtotal only.
 */
export function selectTeamLeaderboard(teams: ReadonlyArray<TeamSummary>): TeamLeaderboardSelection {
  const originalIndex = new Map(teams.map((team, index) => [team.name, index]));
  const ranked = teams
    .filter(teamHasMonetaryRank)
    .sort((a, b) => {
      const costDelta = teamCostCoverage(b).knownTotal - teamCostCoverage(a).knownTotal;
      return costDelta || (originalIndex.get(a.name) ?? 0) - (originalIndex.get(b.name) ?? 0);
    });
  const rankByName = new Map(ranked.map((team, index) => [team.name, index + 1]));
  const rankingUsesKnownSubtotals = teams.some(
    (team) => !costCoverageComplete(teamCostCoverage(team)),
  );
  const podiumTeams = ranked.slice(0, 3);
  const podiumNames = new Set(podiumTeams.map((team) => team.name));

  const tableTeams = [...teams]
    .filter((team) => !podiumNames.has(team.name))
    .sort((a, b) => {
      const aRank = rankByName.get(a.name);
      const bRank = rankByName.get(b.name);
      if (aRank !== undefined && bRank !== undefined) return aRank - bRank;
      if (aRank !== undefined) return -1;
      if (bRank !== undefined) return 1;
      const cleanDelta = Number(teamIsClean(a)) - Number(teamIsClean(b));
      return cleanDelta || (originalIndex.get(a.name) ?? 0) - (originalIndex.get(b.name) ?? 0);
    });

  return { podiumTeams, tableTeams, rankByName, rankingUsesKnownSubtotals };
}
