export const dynamic = "force-dynamic";

import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  CheckCircle2,
  DollarSign,
  Download,
  GitBranch,
  Info,
  Shield,
  ShieldCheck,
  Users,
  Zap,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SavingsCard } from "@/components/dashboard/savings-card";
import { SecurityScore } from "@/components/dashboard/security-score";
import { CostImpactChart } from "@/components/dashboard/cost-impact-chart";
import { ScanTrendChart } from "@/components/dashboard/scan-trend-chart";
import { HotspotChart } from "@/components/dashboard/hotspot-chart";
import { SeverityDonut } from "@/components/dashboard/severity-donut";
import { LiveActivity } from "@/components/dashboard/live-activity";
import { OverviewAnimations, AnimateSection } from "@/components/dashboard/overview-animations";
import { QuickWins } from "@/components/dashboard/quick-wins";
import { safeAuth } from "@/lib/auth-helper";
import {
  fetchOverview,
  fetchTimeline,
  fetchByRepository,
  fetchFindingsList,
  type FinOpsOverview,
  type TimelinePoint,
  type RepositoryCost,
  type FindingSummary,
} from "@/lib/api";

async function loadData(licenseKey: string | null) {
  if (!licenseKey) return null;
  try {
    const [overview, timeline, repos, findings] = await Promise.all([
      fetchOverview(licenseKey),
      fetchTimeline(licenseKey, 30),
      fetchByRepository(licenseKey),
      fetchFindingsList(licenseKey, { status: "open" }),
    ]);
    return { overview, timeline, repos, findings };
  } catch {
    return null;
  }
}

function getRiskGrade(cost: number, openFindings: number): { grade: string; score: number } {
  if (openFindings === 0) return { grade: "A", score: 100 };
  if (cost < 500 && openFindings < 5) return { grade: "A", score: 92 };
  if (cost < 2000 && openFindings < 15) return { grade: "B", score: 78 };
  if (cost < 5000 && openFindings < 30) return { grade: "C", score: 62 };
  if (cost < 10000) return { grade: "D", score: 45 };
  return { grade: "F", score: 20 };
}

async function getLicenseKey(): Promise<string | null> {
  try {
    const { getOrgLicenseKey } = await import("@/lib/api");
    return await getOrgLicenseKey();
  } catch {
    return null;
  }
}

export default async function OverviewPage() {
  await safeAuth();
  const licenseKey = await getLicenseKey();
  const data = await loadData(licenseKey);

  const isDemo = !data;

  const overview: FinOpsOverview = data?.overview ?? {
    total_estimated_cost: 4280,
    potential_savings: 4280,
    resolved_savings: 1740,
    open_findings_count: 23,
    resolved_findings_count: 184,
    suppressed_count: 12,
    total_scans: 1247,
    team_count: 6,
    policy_pass_rate: 0.72,
    baseline_coverage: 8,
  };

  const timeline: TimelinePoint[] = data?.timeline ?? [];
  const repos: RepositoryCost[] = data?.repos ?? [];
  const findings: FindingSummary[] = data?.findings ?? [];

  // Count severities from findings
  const severityCounts = findings.reduce(
    (acc, f) => {
      if (f.severity in acc) acc[f.severity as keyof typeof acc]++;
      return acc;
    },
    { critical: 0, high: 0, medium: 0, low: 0 }
  );
  // Fallback demo counts if no findings
  if (findings.length === 0) {
    severityCounts.critical = 8;
    severityCounts.high = 15;
    severityCounts.medium = 12;
    severityCounts.low = 6;
  }

  const { grade, score } = getRiskGrade(overview.total_estimated_cost, overview.open_findings_count);

  const hotspotData = repos.length > 0
    ? repos.map(r => ({
        repository: r.repository,
        critical_count: r.critical_count,
        high_count: r.high_count,
        estimated_cost: r.total_cost,
      }))
    : [
        { repository: "billing-service", critical_count: 5, high_count: 8, estimated_cost: 1420 },
        { repository: "data-pipeline", critical_count: 3, high_count: 6, estimated_cost: 980 },
        { repository: "user-service", critical_count: 2, high_count: 5, estimated_cost: 720 },
        { repository: "api-gateway", critical_count: 1, high_count: 4, estimated_cost: 540 },
        { repository: "order-service", critical_count: 2, high_count: 2, estimated_cost: 380 },
      ];

  const stats = [
    { title: "Total Scans", value: overview.total_scans.toLocaleString(), icon: Shield },
    { title: "Open Findings", value: overview.open_findings_count.toString(), icon: AlertTriangle },
    { title: "Resolved", value: overview.resolved_findings_count.toString(), icon: CheckCircle2 },
    { title: "Teams", value: overview.team_count.toString(), icon: Users },
    { title: "Suppressed", value: overview.suppressed_count.toString(), icon: ShieldCheck },
  ];

  const gradeColors: Record<string, string> = {
    A: "text-severity-resolved",
    B: "text-severity-low",
    C: "text-severity-medium",
    D: "text-severity-high",
    F: "text-severity-critical",
  };

  return (
    <OverviewAnimations>
      <div className="space-y-6">
        {/* Header */}
        <AnimateSection delay={0}>
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-2xl font-bold tracking-tight">FinOps Overview</h1>
              <p className="text-sm text-muted-foreground">
                Financial debt, risk posture, and cardinality intelligence.
              </p>
            </div>
            <Button variant="outline" size="sm" className="gap-2">
              <Download className="h-3.5 w-3.5" />
              Export PDF Report
            </Button>
          </div>
        </AnimateSection>

        {/* Demo banner */}
        {isDemo && (
          <AnimateSection delay={0.04}>
            <div className="flex items-center gap-3 rounded-lg border border-primary/20 bg-primary/5 px-4 py-3 text-sm text-primary">
              <Info aria-hidden="true" className="h-4 w-4 shrink-0" />
              <p>
                <span className="font-medium">Example data.</span>{" "}
                Run{" "}
                <code className="rounded bg-primary/10 px-1.5 py-0.5 font-mono text-xs">
                  metricguard scan . --upload --license-key $KEY
                </code>{" "}
                to see your real findings here.
              </p>
            </div>
          </AnimateSection>
        )}

        {/* Hero: Risk Score + FinOps Impact */}
        <AnimateSection delay={0.08}>
          <div className="grid gap-6 lg:grid-cols-5">
            <Card className="lg:col-span-2 mesh-gradient relative overflow-hidden">
              <CardContent className="flex items-center justify-center py-8">
                <div className="text-center">
                  <SecurityScore score={score} trend={overview.resolved_savings > 0 ? 5 : 0} />
                  <div className="mt-3">
                    <span className={`text-4xl font-black ${gradeColors[grade]}`}>{grade}</span>
                    <p className="text-xs text-muted-foreground mt-1">Risk Grade</p>
                  </div>
                </div>
              </CardContent>
            </Card>

            <div className="lg:col-span-3 space-y-4">
              {/* Hero waste metric */}
              <Card className="border-severity-critical/20 bg-gradient-to-r from-severity-critical/10 to-transparent glow-md">
                <CardContent className="py-6">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-sm text-muted-foreground flex items-center gap-2">
                        <DollarSign aria-hidden="true" className="h-4 w-4 text-severity-critical" />
                        Monthly FinOps Debt
                      </p>
                      <p className="text-4xl font-black text-severity-critical mt-1 tracking-tight tabular-nums">
                        ${overview.total_estimated_cost.toLocaleString()}
                        <span className="text-lg font-normal text-severity-critical/60">/mo</span>
                      </p>
                    </div>
                    <div className="text-right">
                      {overview.resolved_savings > 0 && (
                        <div className="flex items-center gap-1 text-severity-resolved text-sm">
                          <ArrowDownRight aria-hidden="true" className="h-4 w-4" />
                          <span>${overview.resolved_savings.toLocaleString()} saved</span>
                        </div>
                      )}
                      {overview.policy_pass_rate > 0 && (
                        <Badge variant="outline" className="mt-2">
                          {Math.round(overview.policy_pass_rate * 100)}% Policy Pass Rate
                        </Badge>
                      )}
                    </div>
                  </div>
                </CardContent>
              </Card>

              <SavingsCard
                totalCost={overview.total_estimated_cost}
                potentialSavings={overview.potential_savings}
                resolvedSavings={overview.resolved_savings}
              />
            </div>
          </div>
        </AnimateSection>

        {/* Stats Strip */}
        <AnimateSection delay={0.16}>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            {stats.map((stat) => (
              <Card key={stat.title} className="glass">
                <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                  <CardTitle className="text-sm font-medium text-muted-foreground">{stat.title}</CardTitle>
                  <stat.icon className="h-4 w-4 text-muted-foreground" />
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold">{stat.value}</div>
                </CardContent>
              </Card>
            ))}
          </div>
        </AnimateSection>

        {/* Charts Row */}
        <AnimateSection delay={0.24}>
          <div className="grid gap-6 lg:grid-cols-5">
            <Card className="lg:col-span-3">
              <CardHeader>
                <CardTitle className="text-base">FinOps Debt Timeline (30d)</CardTitle>
                <p className="text-xs text-muted-foreground">Active waste and resolution trend over time</p>
              </CardHeader>
              <CardContent>
                <CostImpactChart data={timeline.length > 0 ? timeline : undefined} />
              </CardContent>
            </Card>
            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle className="text-base">Findings by Severity</CardTitle>
              </CardHeader>
              <CardContent>
                <SeverityDonut {...severityCounts} />
              </CardContent>
            </Card>
          </div>
        </AnimateSection>

        {/* Scan Trends Row */}
        <AnimateSection delay={0.32}>
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Findings Trend (30d)</CardTitle>
                <p className="text-xs text-muted-foreground">Open vs resolved findings over time</p>
              </CardHeader>
              <CardContent>
                <ScanTrendChart
                  data={timeline.length > 0
                    ? timeline.map(t => ({
                        date: t.date.slice(5),
                        issues: t.open_findings,
                        resolved: t.resolved_findings,
                      }))
                    : [
                        { date: "03-01", issues: 28, resolved: 4 },
                        { date: "03-08", issues: 24, resolved: 8 },
                        { date: "03-15", issues: 19, resolved: 13 },
                        { date: "03-22", issues: 15, resolved: 18 },
                        { date: "03-29", issues: 12, resolved: 22 },
                      ]
                  }
                />
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Cost by Repository</CardTitle>
                <p className="text-xs text-muted-foreground">Repositories with highest estimated monthly waste</p>
              </CardHeader>
              <CardContent>
                <HotspotChart data={hotspotData} />
              </CardContent>
            </Card>
          </div>
        </AnimateSection>

        {/* Activity */}
        <AnimateSection delay={0.40}>
          <Card className="glass">
            <CardContent className="pt-6">
              <LiveActivity />
            </CardContent>
          </Card>
        </AnimateSection>

        {/* Quick Wins */}
        {(findings.length > 0 || isDemo) && (
          <AnimateSection delay={0.48}>
            <Card className="glass">
              <CardContent className="pt-6">
                <QuickWins findings={findings.length > 0 ? findings : [
                  { id: "d1", rule_id: "MG-GO-SSA-DB", severity: "critical", message: "", repository: "billing-service", file_path: "internal/metrics/prometheus.go", confidence: 0.94, estimated_monthly_cost: 1420, status: "open", owner: "@platform-team", fingerprint: "", category: "", created_at: "", fix_priority_score: 92, fix_effort: "SIMPLE", estimated_fix_minutes: 15 },
                  { id: "d2", rule_id: "MG-PY-DFA-005", severity: "high", message: "", repository: "data-pipeline", file_path: "pipeline/metrics.py", confidence: 0.88, estimated_monthly_cost: 980, status: "open", owner: "@data-eng", fingerprint: "", category: "", created_at: "", fix_priority_score: 78, fix_effort: "MODERATE", estimated_fix_minutes: 45 },
                  { id: "d3", rule_id: "MG-TS-SSA-HTTP", severity: "high", message: "", repository: "api-gateway", file_path: "src/observability/metrics.ts", confidence: 0.91, estimated_monthly_cost: 720, status: "open", owner: "@backend", fingerprint: "", category: "", created_at: "", fix_priority_score: 71, fix_effort: "TRIVIAL", estimated_fix_minutes: 5 },
                  { id: "d4", rule_id: "MG-JAVA-SSA-HTTP", severity: "medium", message: "", repository: "user-service", file_path: "src/main/java/metrics/UserMetrics.java", confidence: 0.82, estimated_monthly_cost: 540, status: "open", owner: "@backend", fingerprint: "", category: "", created_at: "", fix_priority_score: 55, fix_effort: "SIMPLE", estimated_fix_minutes: 20 },
                  { id: "d5", rule_id: "MG-GO-001", severity: "medium", message: "", repository: "order-service", file_path: "cmd/metrics/gauges.go", confidence: 0.76, estimated_monthly_cost: 380, status: "open", owner: "@platform-team", fingerprint: "", category: "", created_at: "", fix_priority_score: 42, fix_effort: "MODERATE", estimated_fix_minutes: 60 },
                ]} />
              </CardContent>
            </Card>
          </AnimateSection>
        )}
      </div>
    </OverviewAnimations>
  );
}
