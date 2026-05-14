// Public preview of the Teams (CODEOWNERS Leaderboard) page.
// Same sample data as the dashboard had pre-launch — frozen, no API calls.
import Link from "next/link";
import { ArrowRight, Users, Trophy, AlertTriangle, DollarSign, GitBranch, CheckCircle2, Shield } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { KPI } from "@/components/ui/kpi";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { TeamLeaderboardChart } from "@/components/dashboard/team-leaderboard-chart";

export const metadata = {
  title: "MetricGuard — Teams Leaderboard Preview",
  description: "Sample CODEOWNERS-based FinOps debt leaderboard.",
  robots: { index: false, follow: false },
};

const teams = [
  { name: "@platform-team", display_name: "Platform Team", total_findings: 12, critical_count: 3, high_count: 5, estimated_cost: 2840, top_repository: "billing-service" },
  { name: "@data-eng", display_name: "Data Engineering", total_findings: 8, critical_count: 2, high_count: 4, estimated_cost: 1960, top_repository: "data-pipeline" },
  { name: "@backend", display_name: "Backend", total_findings: 6, critical_count: 1, high_count: 3, estimated_cost: 1120, top_repository: "api-gateway" },
  { name: "@frontend", display_name: "Frontend", total_findings: 3, critical_count: 0, high_count: 2, estimated_cost: 480, top_repository: "dashboard-app" },
  { name: "@devops", display_name: "DevOps", total_findings: 1, critical_count: 0, high_count: 0, estimated_cost: 120, top_repository: "infra-configs" },
  { name: "@ml-team", display_name: "ML Team", total_findings: 0, critical_count: 0, high_count: 0, estimated_cost: 0, top_repository: "" },
];

export default function PreviewTeamsPage() {
  const totalWaste = teams.reduce((s, t) => s + t.estimated_cost, 0);
  const totalFindings = teams.reduce((s, t) => s + t.total_findings, 0);
  const cleanTeams = teams.filter(t => t.estimated_cost === 0).length;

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
        <div>
          <h1 className="text-2xl font-semibold tracking-tight flex items-center gap-2">
            <Users aria-hidden="true" className="h-6 w-6" />
            CODEOWNERS Leaderboard · Preview
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            FinOps debt by team, ranked by estimated monthly waste.
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <KPI title="Total Team Debt" value={`$${totalWaste.toLocaleString()}/mo`} icon={DollarSign} variant="danger" />
          <KPI title="Teams Tracked" value={teams.length} icon={Users} />
          <KPI title="Open Findings" value={totalFindings} icon={AlertTriangle} variant="warning" />
          <KPI title="Clean Teams" value={cleanTeams} icon={CheckCircle2} variant="success" />
        </div>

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
                  ) : i === 0 ? (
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

        <Card className="border-primary/20 bg-primary/5">
          <CardContent className="flex flex-col items-center gap-4 py-10 text-center">
            <h2 className="text-2xl font-bold tracking-tight">See your own team leaderboard</h2>
            <p className="max-w-xl text-sm text-muted-foreground">
              Add a <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">CODEOWNERS</code> file
              to your repo and run a scan — teams populate automatically from the file.
            </p>
            <Button asChild size="lg" className="gap-2">
              <Link href="/sign-up">
                Get started
                <ArrowRight aria-hidden="true" className="h-4 w-4" />
              </Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
