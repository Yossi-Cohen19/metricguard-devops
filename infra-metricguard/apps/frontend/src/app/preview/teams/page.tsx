// Public preview of the Teams (CODEOWNERS Leaderboard) page.
//
// Plan 4 Phase 3 Task 8.10 — this page now renders the EXACT populated
// branch of the authenticated /teams surface so screenshot audits + the
// teams-preview-parity Playwright spec can lock all five Spec 5 surfaces
// (TeamsKpiStrip + PodiumHero + TeamsTable + drawer trigger + WallOfFame)
// against a deterministic demo fixture. No API calls; the public preview
// must work without a Clerk session or license key.
//
// The drawer's per-team findings list fetch is fed an empty licenseKey
// inside TeamsShell — the fetch resolves to [] and the drawer renders the
// empty-findings copy, which is the right preview affordance (Canva share
// targets the aggregate, not individual findings).
import Link from "next/link";
import { ArrowRight, Users, Shield } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/dashboard/page-header";
import { PeriodSelector } from "@/components/dashboard/teams/period-selector.client";
import { PageHeaderKebab } from "@/components/dashboard/teams/page-header-kebab.client";
import { TeamsKpiStrip } from "@/components/dashboard/teams/teams-kpi-strip";
import { TeamsShell } from "@/components/dashboard/teams/teams-shell.client";
import { WallOfFame } from "@/components/dashboard/teams/wall-of-fame";
import { demoTeams, demoPreviousTeams, demoResolved } from "@/lib/teams/demo-fixture";
import { aggregateTeamCostCoverage } from "@/lib/teams/monetary";

export const metadata = {
  title: "MetricGuard — Teams Leaderboard Preview",
  description: "Sample CODEOWNERS-based FinOps debt leaderboard.",
  robots: { index: false, follow: false },
};

export default function PreviewTeamsPage() {
  const teams = demoTeams;
  const previousTeams = demoPreviousTeams;
  const resolved = demoResolved;
  const currentCostCoverage = aggregateTeamCostCoverage(teams);
  const previousCostCoverage = aggregateTeamCostCoverage(previousTeams);

  return (
    <div className="min-h-screen bg-background">
      {/* Sticky preview banner */}
      <div className="sticky top-0 z-30 border-b border-warning/20 bg-warning/5 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3 text-sm">
          <div className="flex items-center gap-2 text-warning">
            <Shield aria-hidden="true" className="h-4 w-4" />
            <span className="font-medium">Preview Mode</span>
            <span className="text-muted-foreground">· sample data — sign up to see your real teams.</span>
          </div>
          <Button asChild size="sm" className="gap-2">
            <Link href="/sign-up">
              Get started
              <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
            </Link>
          </Button>
        </div>
      </div>

      <div className="mx-auto max-w-7xl space-y-6 px-4 py-6">
        <PageHeader
          eyebrow="FINOPS · TEAMS"
          title="CODEOWNERS Leaderboard"
          icon={Users}
          subtitle={<>FinOps debt by team, ranked by estimated monthly waste. Period: <span className="font-mono">quarter</span>.</>}
          actions={
            <>
              <PeriodSelector />
              <PageHeaderKebab
                period="quarter"
                aggregateContext={{
                  totalCost: currentCostCoverage.knownTotal,
                  teamsCount: teams.length,
                  weekOverWeekDelta:
                    currentCostCoverage.knownTotal - previousCostCoverage.knownTotal,
                }}
              />
            </>
          }
        />

        <TeamsKpiStrip teams={teams} previousTeams={previousTeams} />

        {/* TeamsShell mounts PodiumHero (with rank-1/2/3 testids the parity
            spec asserts) + TeamsTable (role=table) + TeamDetailDrawer. The
            empty licenseKey is intentional — the drawer's findings fetch
            falls back to [] on auth failure so the demo surface remains
            interactive without needing a real session. */}
        <TeamsShell teams={teams} previousTeams={previousTeams} licenseKey="" />

        <WallOfFame teams={resolved} />
      </div>
    </div>
  );
}
