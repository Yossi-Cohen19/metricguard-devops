export const dynamic = "force-dynamic";

import { Users, Trophy, AlertTriangle, DollarSign, GitBranch, CheckCircle2 } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { KPI } from "@/components/ui/kpi";
import { Badge } from "@/components/ui/badge";
import { safeAuth } from "@/lib/auth-helper";
import { fetchByOwner, type TeamSummary } from "@/lib/api";
import { TeamLeaderboardChart } from "@/components/dashboard/team-leaderboard-chart";
import { EmptyState } from "@/components/dashboard/empty-state";

async function getLicenseKey(): Promise<string | null> {
  try {
    const { getOrgLicenseKey } = await import("@/lib/api");
    return await getOrgLicenseKey();
  } catch {
    return null;
  }
}

async function loadTeams(licenseKey: string): Promise<TeamSummary[] | null> {
  try {
    return await fetchByOwner(licenseKey);
  } catch {
    return null;
  }
}

export default async function TeamsPage() {
  await safeAuth();
  const licenseKey = await getLicenseKey();
  const teams = licenseKey ? await loadTeams(licenseKey) : null;

  const headerBlock = (
    <div>
      <h1 className="text-2xl font-semibold tracking-tight flex items-center gap-2">
        <Users aria-hidden="true" className="h-6 w-6" />
        CODEOWNERS Leaderboard
      </h1>
      <p className="text-sm text-muted-foreground mt-1">
        FinOps debt by team, ranked by estimated monthly waste.
      </p>
    </div>
  );

  if (!licenseKey) {
    return (
      <div className="space-y-6">
        {headerBlock}
        <EmptyState variant="no-license" pending />
      </div>
    );
  }
  if (!teams || teams.length === 0) {
    return (
      <div className="space-y-6">
        {headerBlock}
        <EmptyState previewHref="/preview/teams"
          variant="no-scans"
          description={
            <>
              Once you upload a scan with a{" "}
              <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">CODEOWNERS</code>{" "}
              file in the repo, teams will be ranked here by estimated monthly waste.
            </>
          }
        />
      </div>
    );
  }

  const totalWaste = teams.reduce((sum, t) => sum + t.estimated_cost, 0);
  const totalFindings = teams.reduce((sum, t) => sum + t.total_findings, 0);
  const cleanTeams = teams.filter(t => t.estimated_cost === 0).length;
  const topTeamHasDebt = teams.length > 0 && teams[0].estimated_cost > 0;

  return (
    <div className="space-y-6">
      {headerBlock}

      {/* Summary Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KPI title="Total Team Debt" value={`$${totalWaste.toLocaleString()}/mo`} icon={DollarSign} variant="danger" />
        <KPI title="Teams Tracked" value={teams.length} icon={Users} />
        <KPI title="Open Findings" value={totalFindings} icon={AlertTriangle} variant={totalFindings > 0 ? "warning" : "default"} />
        <KPI title="Clean Teams" value={cleanTeams} icon={CheckCircle2} variant="success" />
      </div>

      {/* Leaderboard Chart */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Trophy aria-hidden="true" className="h-4 w-4 text-severity-medium" />
            Waste by Team
          </CardTitle>
          <CardDescription>Horizontal bars ranked by estimated monthly cost impact</CardDescription>
        </CardHeader>
        <CardContent>
          <TeamLeaderboardChart teams={teams} />
        </CardContent>
      </Card>

      {/* Team Cards Grid */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {teams.map((team, i) => (
          <Card key={team.name} className={team.estimated_cost === 0 ? "border-severity-resolved/30" : ""}>
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between">
                <CardTitle className="text-base font-semibold">{team.display_name}</CardTitle>
                {team.estimated_cost === 0 ? (
                  <Badge variant="success" className="gap-1">
                    <CheckCircle2 aria-hidden="true" className="h-3 w-3" /> Clean
                  </Badge>
                ) : i === 0 && topTeamHasDebt ? (
                  <Badge variant="destructive" className="gap-1">
                    <AlertTriangle aria-hidden="true" className="h-3 w-3" /> #1 Debt
                  </Badge>
                ) : null}
              </div>
              <p className="text-xs text-muted-foreground font-mono">{team.name}</p>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-3 gap-3 text-center">
                <div>
                  <p className="text-lg font-bold tabular-nums text-severity-critical">
                    ${team.estimated_cost.toLocaleString()}
                  </p>
                  <p className="text-[10px] text-muted-foreground">Monthly Waste</p>
                </div>
                <div>
                  <p className="text-lg font-bold tabular-nums">{team.total_findings}</p>
                  <p className="text-[10px] text-muted-foreground">Findings</p>
                </div>
                <div>
                  <p className="text-lg font-bold tabular-nums text-severity-critical">{team.critical_count}</p>
                  <p className="text-[10px] text-muted-foreground">Critical</p>
                </div>
              </div>
              {team.top_repository && (
                <div className="mt-3 flex items-center gap-1.5 text-xs text-muted-foreground">
                  <GitBranch aria-hidden="true" className="h-3 w-3" />
                  Top repo:{" "}
                  <span className="font-mono text-foreground">{team.top_repository}</span>
                </div>
              )}
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
