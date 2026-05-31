export const dynamic = "force-dynamic";

import {
  AlertTriangle,
  ArrowDownRight,
  CheckCircle2,
  DollarSign,
  Download,
  Shield,
  ShieldCheck,
  Users,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { KPI } from "@/components/ui/kpi";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SavingsCard } from "@/components/dashboard/savings-card";
import { SecurityScore } from "@/components/dashboard/security-score";
import { CostImpactChart } from "@/components/dashboard/cost-impact-chart";
import { ScanTrendChart } from "@/components/dashboard/scan-trend-chart";
import { CostHotspotTreemap } from "@/components/charts/cost-hotspot-treemap.client";
import { layoutTreemap } from "@/lib/treemap/layout";
import { SeverityDonut } from "@/components/dashboard/severity-donut";
import { LiveActivity } from "@/components/dashboard/live-activity";
import { OverviewAnimations, AnimateSection } from "@/components/dashboard/overview-animations";
import { QuickWins } from "@/components/dashboard/quick-wins";
import { EmptyState } from "@/components/dashboard/empty-state";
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

  const headerBlock = (
    <div className="flex items-center justify-between">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">FinOps Overview</h1>
        <p className="text-sm text-muted-foreground">
          Financial debt, risk posture, and cardinality intelligence.
        </p>
      </div>
      <Button variant="outline" size="sm" className="gap-2" disabled={!data}>
        <Download className="h-3.5 w-3.5" />
        Export PDF Report
      </Button>
    </div>
  );

  // Show the empty state until the user has actually uploaded a scan.
  // - !licenseKey      → org just signed up; license metadata still propagating.
  // - !data            → API unreachable or no scans yet.
  // - total_scans == 0 → license issued but no scans uploaded.
  if (!licenseKey) {
    return (
      <div className="space-y-6">
        {headerBlock}
        <EmptyState variant="no-license" pending />
      </div>
    );
  }
  if (!data || data.overview.total_scans === 0) {
    return (
      <div className="space-y-6">
        {headerBlock}
        <EmptyState variant="no-scans" previewHref="/preview" />
      </div>
    );
  }

  const overview: FinOpsOverview = data.overview;
  const timeline: TimelinePoint[] = data.timeline;
  const repos: RepositoryCost[] = data.repos;
  const findings: FindingSummary[] = data.findings;

  const severityCounts = findings.reduce(
    (acc, f) => {
      if (f.severity in acc) acc[f.severity as keyof typeof acc]++;
      return acc;
    },
    { critical: 0, high: 0, medium: 0, low: 0 }
  );

  const { grade, score } = getRiskGrade(overview.total_estimated_cost, overview.open_findings_count);

  const hotspotData = repos.map(r => ({
    repository: r.repository,
    critical_count: r.critical_count,
    high_count: r.high_count,
    estimated_cost: r.total_cost,
  }));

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
        <AnimateSection delay={0}>{headerBlock}</AnimateSection>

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
              <KPI key={stat.title} title={stat.title} value={stat.value} icon={stat.icon} />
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
                <CostImpactChart data={timeline.length > 0 ? timeline : []} />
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
                  data={timeline.map(t => ({
                    date: t.date.slice(5),
                    issues: t.open_findings,
                    resolved: t.resolved_findings,
                  }))}
                />
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Cost Hotspot</CardTitle>
                <p className="text-xs text-muted-foreground">Repositories sized by monthly waste, colored by severity density</p>
              </CardHeader>
              <CardContent>
                <CostHotspotTreemap
                  rects={layoutTreemap(
                    hotspotData.map((d) => ({
                      repository: d.repository,
                      totalCost: d.estimated_cost,
                      findingCount: (d.critical_count ?? 0) + (d.high_count ?? 0),
                      criticalCount: d.critical_count ?? 0,
                      highCount: d.high_count ?? 0,
                    })),
                    { width: 800, height: 320 },
                  )}
                  height={320}
                />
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
        {findings.length > 0 && (
          <AnimateSection delay={0.48}>
            <Card className="glass">
              <CardContent className="pt-6">
                <QuickWins findings={findings} />
              </CardContent>
            </Card>
          </AnimateSection>
        )}
      </div>
    </OverviewAnimations>
  );
}
