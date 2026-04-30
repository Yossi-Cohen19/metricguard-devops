export const dynamic = "force-dynamic";

import { Users, Trophy, AlertTriangle, DollarSign, GitBranch, CheckCircle2, Info } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { safeAuth } from "@/lib/auth-helper";
import { fetchByOwner, type TeamSummary } from "@/lib/api";
import { TeamLeaderboardChart } from "@/components/dashboard/team-leaderboard-chart";

const DEMO_TEAMS: TeamSummary[] = [
  { name: "@platform-team", display_name: "Platform Team", total_findings: 12, critical_count: 3, high_count: 5, estimated_cost: 2840, top_repository: "billing-service" },
  { name: "@data-eng", display_name: "Data Engineering", total_findings: 8, critical_count: 2, high_count: 4, estimated_cost: 1960, top_repository: "data-pipeline" },
  { name: "@backend", display_name: "Backend", total_findings: 6, critical_count: 1, high_count: 3, estimated_cost: 1120, top_repository: "api-gateway" },
  { name: "@frontend", display_name: "Frontend", total_findings: 3, critical_count: 0, high_count: 2, estimated_cost: 480, top_repository: "dashboard-app" },
  { name: "@devops", display_name: "DevOps", total_findings: 1, critical_count: 0, high_count: 0, estimated_cost: 120, top_repository: "infra-configs" },
  { name: "@ml-team", display_name: "ML Team", total_findings: 0, critical_count: 0, high_count: 0, estimated_cost: 0, top_repository: "" },
];

async function getLicenseKey(): Promise<string | null> {
  try {
    const { getOrgLicenseKey } = await import("@/lib/api");
    return await getOrgLicenseKey();
  } catch {
    return null;
  }
}

export default async function TeamsPage() {
  await safeAuth();
  const licenseKey = await getLicenseKey();

  let teams: TeamSummary[] = DEMO_TEAMS;
  let isDemo = true;
  if (licenseKey) {
    try {
      const result = await fetchByOwner(licenseKey);
      if (result.length > 0) {
        teams = result;
        isDemo = false;
      }
    } catch { /* use demo data */ }
  }

  const totalWaste = teams.reduce((sum, t) => sum + t.estimated_cost, 0);
  const totalFindings = teams.reduce((sum, t) => sum + t.total_findings, 0);
  const cleanTeams = teams.filter(t => t.estimated_cost === 0).length;
  const topTeamHasDebt = teams.length > 0 && teams[0].estimated_cost > 0;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-semibold tracking-tight flex items-center gap-2">
          <Users aria-hidden="true" className="h-6 w-6" />
          CODEOWNERS Leaderboard
        </h1>
        <p className="text-sm text-muted-foreground mt-1">
          FinOps debt by team, ranked by estimated monthly waste.
        </p>
      </div>

      {isDemo && (
        <div className="flex items-center gap-3 rounded-lg border border-primary/20 bg-primary/5 px-4 py-3 text-sm text-primary">
          <Info aria-hidden="true" className="h-4 w-4 shrink-0" />
          <p>
            <span className="font-medium">Example data.</span>{" "}
            Upload a scan to see your real team leaderboard.
          </p>
        </div>
      )}

      {/* Summary Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="glass">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Total Team Debt</CardTitle>
            <DollarSign aria-hidden="true" className="h-4 w-4 text-severity-critical" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold tabular-nums text-severity-critical">
              ${totalWaste.toLocaleString()}/mo
            </div>
          </CardContent>
        </Card>

        <Card className="glass">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Teams Tracked</CardTitle>
            <Users aria-hidden="true" className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold tabular-nums">{teams.length}</div>
          </CardContent>
        </Card>

        <Card className="glass">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Open Findings</CardTitle>
            <AlertTriangle aria-hidden="true" className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold tabular-nums">{totalFindings}</div>
          </CardContent>
        </Card>

        <Card className="glass">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Clean Teams</CardTitle>
            <CheckCircle2 aria-hidden="true" className="h-4 w-4 text-severity-resolved" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold tabular-nums text-severity-resolved">{cleanTeams}</div>
          </CardContent>
        </Card>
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
