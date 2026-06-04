export const dynamic = "force-dynamic";

import { Users } from "lucide-react";
import { safeAuth } from "@/lib/auth-helper";
import { fetchByOwner, fetchByOwnerAt, fetchOwnerTrend, type OwnerTrendPoint, type TeamSummary } from "@/lib/api";
import { getOrgLicenseKey } from "@/lib/api-server";
import { EmptyState } from "@/components/dashboard/empty-state";
import { EmptyStateTeams } from "@/components/dashboard/empty-state-teams";
import { PageHeader } from "@/components/dashboard/page-header";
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

// Resolved-teams source: until a /api/v1/findings/by-owner/resolved endpoint
// lands (Spec 2 §5.2(b) — same data, no schema change), derive from existing
// /by-owner snapshot by treating teams with zero current debt as 'recently
// cleaned'. Real source flips on without touching this page's contract.
function deriveResolved(teams: TeamSummary[]): ResolvedTeam[] {
  return teams
    .filter((t) => t.estimated_cost === 0 && t.total_findings > 0)
    .map((t) => ({
      name: t.name,
      display_name: t.display_name,
      resolved_cost_per_month: 0, // placeholder until backend provides historical cost
      findings_closed: t.total_findings,
      median_days_to_fix: 0,
    }));
}

function TeamsHeader({ period }: { period: string }) {
  // Plan 4 Phase 2 Task 8.1 — adopt shared Bold-Editorial <PageHeader />.
  // Preserves dynamic period text + PeriodSelector actions; visual ramp
  // upgrades to 3xl/md:4xl + mono eyebrow per GAP 2.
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
      actions={<PeriodSelector />}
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

    const resolved = deriveResolved(teams);

    return (
      <div className="space-y-6">
        <TeamsHeader period={period} />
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
