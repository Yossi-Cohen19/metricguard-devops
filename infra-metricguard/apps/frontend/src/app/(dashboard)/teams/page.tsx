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

import { Users } from "lucide-react";
import { safeAuth } from "@/lib/auth-helper";
import { fetchByOwner, fetchByOwnerAt, fetchByOwnerResolved, fetchOwnerTrend, type OwnerTrendPoint, type TeamSummary } from "@/lib/api";
import { getOrgLicenseKey } from "@/lib/api-server";
import { EmptyState } from "@/components/dashboard/empty-state";
import { EmptyStateTeams } from "@/components/dashboard/empty-state-teams";
import { TeamOnboardingProgress } from "@/components/dashboard/teams/team-onboarding-progress";
import { PageHeader } from "@/components/dashboard/page-header";
import { PageHeaderKebab } from "@/components/dashboard/teams/page-header-kebab.client";
import { PeriodSelector } from "@/components/dashboard/teams/period-selector.client";
import { TeamsKpiStrip } from "@/components/dashboard/teams/teams-kpi-strip";
import { TeamsShell } from "@/components/dashboard/teams/teams-shell.client";
import { WallOfFame } from "@/components/dashboard/teams/wall-of-fame";
import { parsePeriod, periodPreviousBoundary, type Period } from "@/lib/teams/period";
import type { ResolvedTeam } from "@/lib/teams/resolved";

async function loadTeams(licenseKey: string): Promise<TeamSummary[] | null> {
  try {
    return await fetchByOwner(licenseKey);
  } catch {
    return null;
  }
}

// Plan 4 Phase 2 Task 8.9 — real resolved-teams source. The Go handler
// GET /api/v1/findings/by-owner/resolved returns owners ranked by SUM of
// estimated_monthly_cost over RESOLVED findings in the lookback window
// (default 90 days, matches the WallOfFame card subtitle), with
// median_days_to_fix computed via percentile_cont(0.5). On network or parse
// failure we fall back to an empty array → WallOfFame renders its teaching
// empty state (sample row + quarterly-review framing) rather than crashing.
async function loadResolved(licenseKey: string): Promise<ResolvedTeam[]> {
  try {
    return await fetchByOwnerResolved(licenseKey);
  } catch {
    return [];
  }
}

interface TeamsHeaderProps {
  period: string;
  /**
   * Plan 4 Phase 3 Task 8.4 — aggregate KPI context for the page-level
   * Share quarterly snapshot kebab. Only the populated branch passes it;
   * empty/no-license branches omit the kebab so there is no aggregate to
   * share yet.
   */
  shareContext?: {
    period: Period;
    aggregateContext: { totalCost: number; teamsCount: number; weekOverWeekDelta: number };
  };
}

function TeamsHeader({ period, shareContext }: TeamsHeaderProps) {
  // Plan 4 Phase 2 Task 8.1 — adopt shared Bold-Editorial <PageHeader />.
  // Preserves dynamic period text + PeriodSelector actions; visual ramp
  // upgrades to 3xl/md:4xl + mono eyebrow per GAP 2.
  // Plan 4 Phase 3 Task 8.4 — when a populated branch passes shareContext,
  // append PageHeaderKebab to the actions slot for Canva share / link copy.
  const actions = shareContext ? (
    <>
      <PeriodSelector />
      <PageHeaderKebab period={shareContext.period} aggregateContext={shareContext.aggregateContext} />
    </>
  ) : (
    <PeriodSelector />
  );
  return (
    <PageHeader
      eyebrow="FINOPS · TEAMS"
      title="CODEOWNERS Leaderboard"
      icon={Users}
      subtitle={
        <>
          FinOps debt by team, ranked by estimated monthly waste. Period: <span className="font-mono">{period}</span>.
        </>
      }
      actions={actions}
    />
  );
}

export default async function TeamsPage({ searchParams }: { searchParams: Promise<{ period?: string }> }) {
  let period = '30d';
  try {
    await safeAuth();
    const params = await searchParams;
    period = parsePeriod(params.period ?? null);

    const licenseKey = await getOrgLicenseKey();
    const teams = licenseKey ? await loadTeams(licenseKey) : null;

    if (!licenseKey) {
      return (
        <div className="space-y-6">
          <TeamsHeader period={period} />
          <EmptyState variant="no-license" pending />
        </div>
      );
    }
    if (!teams || teams.length === 0) {
      return (
        <div className="space-y-6">
          <TeamsHeader period={period} />
          <EmptyStateTeams />
          {/* Plan 4 Phase 3 Inc 13 Task 13.10 — empty-state density parity. */}
          <TeamOnboardingProgress />
          <div className="mt-6">
            <EmptyState
              previewHref="/preview/teams"
              variant="no-scans"
              description={
                <>
                  Once you upload a scan with a {" "}
                  <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">CODEOWNERS</code>{" "}
                  file in the repo, teams will be ranked here by estimated monthly waste.
                </>
              }
            />
          </div>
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
    // strip. Owners derived from the same cost-desc sort PodiumHero uses
    // (top 3 with non-zero cost). Network failure gracefully degrades to an
    // empty map → PodiumHero falls back to the pre-Task-8.7 layout (no
    // sparkline rendered, no page crash).
    const top3Names = [...teams]
      .filter((t) => t.estimated_cost > 0)
      .sort((a, b) => b.estimated_cost - a.estimated_cost)
      .slice(0, 3)
      .map((t) => t.name);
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
    // aggregate. totalCost mirrors TeamsKpiStrip's "Total Team Debt" tile so
    // the Canva quarterly-snapshot card always carries the same anchor
    // number the user just read at the top of the page.
    const totalCost = teams.reduce((s, t) => s + t.estimated_cost, 0);
    const prevTotalCost = previousTeams ? previousTeams.reduce((s, t) => s + t.estimated_cost, 0) : totalCost;
    const shareContext = {
      period: period as Period,
      aggregateContext: {
        totalCost,
        teamsCount: teams.length,
        weekOverWeekDelta: totalCost - prevTotalCost,
      },
    };

    return (
      <div className="space-y-6">
        <TeamsHeader period={period} shareContext={shareContext} />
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
        <EmptyState variant="no-scans" previewHref="/preview/teams" />
      </div>
    );
  }
}
