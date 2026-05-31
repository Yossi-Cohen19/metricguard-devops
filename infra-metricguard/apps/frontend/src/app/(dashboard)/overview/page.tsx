export const experimental_ppr = true;

import { Suspense } from "react";
import dynamic from "next/dynamic";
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
import { CostHotspotTreemap } from "@/components/charts/cost-hotspot-treemap.client";
import { layoutTreemap } from "@/lib/treemap/layout";
import { OverviewAnimations, AnimateSection } from "@/components/dashboard/overview-animations";
import { QuickWins, type QuickWin } from "@/components/quick-wins/quick-wins";
import { EmptyState } from "@/components/dashboard/empty-state";
import { RiskStrip } from "@/components/strips/risk-strip";
import { KpiStrip } from "@/components/strips/kpi-strip";
import { HeroSkeleton } from "@/components/hero/hero-skeleton";
import { CanvaFooterCta } from "@/components/canva/canva-footer-cta";
import { safeAuth } from "@/lib/auth-helper";
import { getOrgLicenseKey } from "@/lib/api";
import { loadOverviewData } from "./_data";
import { HeroData } from "./_hero-data";
import type { FinOpsOverview, TimelinePoint, RepositoryCost, FindingSummary } from "@/lib/api";

// Inc 7 chart islands — dynamic to keep RSC parent thin (Spec §9.4 rule 4)
const FinopsDebtTimeline = dynamic(
  () => import("@/components/charts/finops-debt-timeline.client").then((m) => m.FinopsDebtTimeline),
  { ssr: false, loading: () => <div className="h-72 animate-pulse rounded-md bg-muted" /> },
);
const SeverityDonut = dynamic(
  () => import("@/components/charts/severity-donut.client").then((m) => m.SeverityDonut),
  { ssr: false, loading: () => <div className="h-72 animate-pulse rounded-md bg-muted" /> },
);
const FindingsTrend = dynamic(
  () => import("@/components/charts/findings-trend.client").then((m) => m.FindingsTrend),
  { ssr: false, loading: () => <div className="h-80 animate-pulse rounded-md bg-muted" /> },
);
const ActivityFeed = dynamic(
  () => import("@/components/live/activity-feed.client").then((m) => m.ActivityFeed),
  { ssr: false, loading: () => <div className="h-64 animate-pulse rounded-md bg-muted" /> },
);

const EFFORT_TO_BUCKET: Record<string, QuickWin["effort"]> = {
  low: "Low",
  medium: "Med",
  high: "High",
};

function getRiskGrade(cost: number, openFindings: number): { grade: "A" | "B" | "C" | "D" | "F"; score: number } {
  if (openFindings === 0) return { grade: "A", score: 100 };
  if (cost < 500 && openFindings < 5) return { grade: "A", score: 92 };
  if (cost < 2000 && openFindings < 15) return { grade: "B", score: 78 };
  if (cost < 5000 && openFindings < 30) return { grade: "C", score: 62 };
  if (cost < 10000) return { grade: "D", score: 45 };
  return { grade: "F", score: 20 };
}

async function getLicenseKey(): Promise<string | null> {
  try {
    return await getOrgLicenseKey();
  } catch {
    return null;
  }
}

export default async function OverviewPage() {
  // Task 4.1 ESLint rule (await safeAuth above the Suspense boundary) is a
  // known carry-forward concern from Task 2.7. The rule isn't wired into
  // `npm run lint` yet, so this won't fail. PPR landing will surface it.
  await safeAuth();
  const licenseKey = await getLicenseKey();

  const headerBlock = (
    <div className="flex items-center justify-between">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">FinOps Overview</h1>
        <p className="text-sm text-muted-foreground">
          Financial debt, risk posture, and cardinality intelligence.
        </p>
      </div>
      <Button variant="outline" size="sm" className="gap-2" disabled={!licenseKey}>
        <Download className="h-3.5 w-3.5" />
        Export PDF Report
      </Button>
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

  const data = await loadOverviewData(licenseKey);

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

  // Inc 7 derived series
  const finopsDebtSeries = timeline.map((t) => ({
    date: t.date,
    active: t.open_findings,
    resolved: t.resolved_findings,
  }));
  const findingsTrendSeries = finopsDebtSeries.map((p) => ({
    date: p.date,
    open: p.active,
    resolved: p.resolved,
  }));
  const findingsTrendAnnotations: { date: string; label: string }[] = [];
  const quickWinItems: QuickWin[] = findings.slice(0, 25).map((f) => ({
    id: f.id,
    ruleId: f.rule_id,
    title: f.message,
    savedPerMo: f.estimated_monthly_cost ?? 0,
    effort: EFFORT_TO_BUCKET[(f.fix_effort ?? "medium").toLowerCase()] ?? "Med",
    findingId: f.id,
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

  // Task 6.10 — Canva footer CTA deck payload.
  // Real SSR bindings (anonymizer + top wasters from findings) land in a later
  // task; this task only proves the footer renders + wires the click → share API.
  const canvaDeck = {
    orgName: "your-organization",
    dateLabel: new Date().toLocaleDateString("en-US", {
      month: "long",
      day: "numeric",
      year: "numeric",
    }),
    finopsDebtMonthly: overview.total_estimated_cost,
    riskGrade: grade,
    monthOverMonthDelta: 0,
    topWasters: findings.slice(0, 3).map((f, i) => ({
      rank: i + 1,
      ruleId: f.rule_id,
      title: f.message,
      monthlySavings: f.estimated_monthly_cost ?? 0,
    })),
    demoMode: false,
  };

  return (
    <OverviewAnimations>
      <div className="space-y-6">
        {/* Header */}
        <AnimateSection delay={0}>{headerBlock}</AnimateSection>

        {/* Hero: streamed dynamic subtree behind Suspense. PPR-ready. */}
        <AnimateSection delay={0.04}>
          <Suspense fallback={<HeroSkeleton />}>
            <HeroData />
          </Suspense>
        </AnimateSection>

        {/* Risk + KPI Strips (static shell — instant, PPR-eligible) */}
        <AnimateSection delay={0.08}>
          <RiskStrip
            grade={grade}
            gradeDelta={0}
            policyPassRate={overview.policy_pass_rate}
            policyPassDelta={0}
            savedThisQuarter={overview.resolved_savings}
            shippedFixes={overview.resolved_findings_count}
            activeFindings={overview.open_findings_count}
            activeFindingsDelta={0}
          />
        </AnimateSection>

        <AnimateSection delay={0.12}>
          <KpiStrip
            totalScans={overview.total_scans}
            openFindings={overview.open_findings_count}
            resolved={overview.resolved_findings_count}
            teams={overview.team_count}
            suppressed={overview.suppressed_count}
            deltas={{ scans: "", open: "", resolved: "", teams: "", suppressed: "" }}
          />
        </AnimateSection>

        {/* Legacy Hero: Risk Score + FinOps Impact (kept for parity with 2.7 layout) */}
        <AnimateSection delay={0.16}>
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

        {/* Stats Strip (legacy KPI cards — kept) */}
        <AnimateSection delay={0.20}>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            {stats.map((stat) => (
              <KPI key={stat.title} title={stat.title} value={stat.value} icon={stat.icon} />
            ))}
          </div>
        </AnimateSection>

        {/* Charts Duo — Inc 7 Tasks 7.1 + 7.2 */}
        <AnimateSection delay={0.24}>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1.4fr_1fr]">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">FinOps Debt Timeline (30d)</CardTitle>
                <p className="text-xs text-muted-foreground">Active waste and resolution trend over time</p>
              </CardHeader>
              <CardContent>
                <FinopsDebtTimeline data={finopsDebtSeries} />
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Findings by Severity</CardTitle>
              </CardHeader>
              <CardContent>
                <SeverityDonut data={severityCounts} />
              </CardContent>
            </Card>
          </div>
        </AnimateSection>

        {/* Findings Trend — Inc 7 Task 7.3 (full-width) */}
        <AnimateSection delay={0.30}>
          <Card className="w-full">
            <CardHeader>
              <CardTitle className="text-base">Findings Trend</CardTitle>
              <p className="text-xs text-muted-foreground">Open vs resolved with sprint annotations</p>
            </CardHeader>
            <CardContent>
              <FindingsTrend data={findingsTrendSeries} annotations={findingsTrendAnnotations} />
            </CardContent>
          </Card>
        </AnimateSection>

        {/* Cost Hotspot Treemap */}
        <AnimateSection delay={0.36}>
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
        </AnimateSection>

        {/* Live Activity — Inc 7 Task 7.4 */}
        <AnimateSection delay={0.40}>
          <Card>
            <CardHeader><CardTitle className="text-base">Live Activity</CardTitle></CardHeader>
            <CardContent className="p-0">
              <ActivityFeed streamUrl="/api/ticker/stream" />
            </CardContent>
          </Card>
        </AnimateSection>

        {/* Quick Wins — Inc 7 Task 7.5 */}
        {quickWinItems.length > 0 && (
          <AnimateSection delay={0.48}>
            <Card>
              <CardHeader><CardTitle className="text-base">Quick Wins</CardTitle></CardHeader>
              <CardContent className="p-0">
                <QuickWins items={quickWinItems} />
              </CardContent>
            </Card>
          </AnimateSection>
        )}

        {/* Task 6.10 — Canva footer CTA */}
        <AnimateSection delay={0.56}>
          <CanvaFooterCta deck={canvaDeck} />
        </AnimateSection>
      </div>
    </OverviewAnimations>
  );
}
