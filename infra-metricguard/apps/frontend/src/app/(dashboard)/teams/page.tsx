export const dynamic = "force-dynamic";

/*
 * SPEC 5.1 DECISION (GAP 10, Plan 4): The "demoted Ranks 4-10 Recharts
 * horizontal bar" option was intentionally collapsed into <TeamsTable>.
 * The dense table already conveys relative size via the $/mo column with
 * tabular-nums, and adding a Recharts island would breach the 130KB route
 * JS budget once recharts is bundled (Spec 1 perf token). If a
 * compressed visual at-a-glance is needed for ranks 4-10, prefer adding
 * an inline SVG <PodiumSparkline>-style mini-bar inside TeamsTable's $/mo
 * cell rather than re-introducing recharts.
 */

import { safeAuth } from "@/lib/auth-helper";
import { fetchByOwner, fetchByOwnerAt, fetchByOwnerResolved, fetchOwnerTrend, type OwnerTrendPoint, type TeamSummary } from "@/lib/api";
import { getOrgLicenseKey } from "@/lib/api-server";
import { EmptyState } from "@/components/dashboard/empty-state";
import { ServiceUnavailable } from "@/components/dashboard/service-unavailable";
import { EmptyStateTeams } from "@/components/dashboard/empty-state-teams";
import { TeamOnboardingProgress } from "@/components/dashboard/teams/team-onboarding-progress";
import { TeamsHeader } from "@/components/dashboard/teams/teams-header";
import { TeamsKpiStrip } from "@/components/dashboard/teams/teams-kpi-strip";
import { TeamsShell } from "@/components/dashboard/teams/teams-shell.client";
import { WallOfFame } from "@/components/dashboard/teams/wall-of-fame";
import { parsePeriod, periodPreviousBoundary, type Period } from "@/lib/teams/period";
import type { ResolvedTeam } from "@/lib/teams/resolved";
import { costCoverageComplete } from "@/lib/findings/cost-state";
import {
  aggregateTeamCostCoverage,
  selectTeamLeaderboard,
} from "@/lib/teams/monetary";

async function loadTeams(licenseKey: string): Promise<TeamSummary[]> {
  return fetchByOwner(licenseKey);
}

// Plan 4 Phase 2 Task 8.9 — real resolved-teams source. The Go handler
// GET /api/v1/findings/by-owner/resolved returns owners ranked by SUM of
// estimated_monthly_cost over RESOLVED findings in the lookback window
// (default 90 days, matches the WallOfFame card subtitle), with
// median_days_to_fix computed via percentile_cont(0.5). On network or parse
// A rejected request remains distinct from a successful empty response so the
// Wall of Fame never teaches "no resolved findings" when the evidence failed.
async function loadResolved(licenseKey: string): Promise<ResolvedTeam[] | undefined> {
  try {
    return await fetchByOwnerResolved(licenseKey);
  } catch {
    return undefined;
  }
}

export default async function TeamsPage({ searchParams }: { searchParams: Promise<{ period?: string }> }) {
  let period = '30d';
  try {
    await safeAuth();
    const params = await searchParams;
    period = parsePeriod(params.period ?? null);

    const licenseKey = await getOrgLicenseKey();

    if (!licenseKey) {
      return (
        <div className="space-y-6">
          <TeamsHeader period={period} />
          <EmptyState variant="no-license" pending />
        </div>
      );
    }

    const teams = await loadTeams(licenseKey);
    if (teams.length === 0) {
      return (
        <div className="space-y-6">
          <TeamsHeader period={period} />
          <EmptyStateTeams />
          {/* Plan 4 Phase 3 Inc 13 Task 13.10 — empty-state density parity. */}
          <TeamOnboardingProgress />
        </div>
      );
    }

    // Plan 4 Phase 2 Task 8.5 — period-aware previous snapshot. /teams renders
    // week-over-week DeltaChips using the prior-period TeamSummary list pulled
    // via /api/v1/findings/by-owner?at=<ISO>. Boundary derives from the
    // selected period (week → -7d, month → -30d, etc.). Network/parse failure
    // gracefully degrades to `undefined` so the strip omits chips instead of
    // crashing the page.
    const boundary = periodPreviousBoundary(period as Period);
    const previousTeams = await fetchByOwnerAt(licenseKey, boundary.toISOString()).catch(() => undefined);

    // Plan 4 Phase 2 Task 8.7 — top-3 trend fetch for the PodiumSparkline
    // strip. Owners derive from the same shared known-subtotal selection that
    // TeamsShell passes to PodiumHero. Network failure gracefully degrades to an
    // empty map → PodiumHero falls back to the pre-Task-8.7 layout (no
    // sparkline rendered, no page crash).
    const top3Names = selectTeamLeaderboard(teams).podiumTeams.map((team) => team.name);
    let trendByOwner: Record<string, OwnerTrendPoint[]> | undefined;
    if (top3Names.length > 0) {
      const trend = await fetchOwnerTrend(licenseKey, { weeks: 4, owners: top3Names }).catch(
        () => undefined,
      );
      if (trend) {
        trendByOwner = {};
        for (const s of trend.series) {
          trendByOwner[s.owner] = s.points;
        }
      }
    }

    const resolved = await loadResolved(licenseKey);

    // Plan 4 Phase 3 Task 8.4 — synthesize the page-level Share kebab
    // aggregate. totalCost mirrors TeamsKpiStrip's "Estimated Team Waste" tile so
    // the Canva quarterly-snapshot card always carries the same anchor
    // number the user just read at the top of the page.
    const currentCostCoverage = aggregateTeamCostCoverage(teams);
    const previousCostCoverage = previousTeams
      ? aggregateTeamCostCoverage(previousTeams)
      : undefined;
    const canShareMonetarySnapshot =
      previousTeams !== undefined &&
      previousTeams.length > 0 &&
      previousCostCoverage !== undefined &&
      costCoverageComplete(currentCostCoverage) &&
      costCoverageComplete(previousCostCoverage);
    const shareContext = {
      period: period as Period,
      aggregateContext: canShareMonetarySnapshot
        ? {
            totalCost: currentCostCoverage.knownTotal,
            teamsCount: teams.length,
            weekOverWeekDelta:
              currentCostCoverage.knownTotal - previousCostCoverage.knownTotal,
          }
        : undefined,
      canvaUnavailableReason: canShareMonetarySnapshot
        ? undefined
        : "Canva snapshot unavailable until current and prior monetary coverage are complete.",
    };

    return (
      <div className="space-y-6">
        <TeamsHeader
          period={period}
          rankingUsesKnownSubtotal={!costCoverageComplete(currentCostCoverage)}
          shareContext={shareContext}
        />
        <TeamsKpiStrip teams={teams} previousTeams={previousTeams} />
        <TeamsShell
          teams={teams}
          previousTeams={previousTeams}
          licenseKey={licenseKey}
          trendByOwner={trendByOwner}
        />
        <WallOfFame teams={resolved} />
      </div>
    );
  } catch {
    return (
      <div className="space-y-6">
        <TeamsHeader period={period} />
        <ServiceUnavailable surface="Teams" />
      </div>
    );
  }
}
