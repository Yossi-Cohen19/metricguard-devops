export const experimental_ppr = true;

import { Suspense } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { OverviewAnimations, AnimateSection } from "@/components/dashboard/overview-animations";
import { QuickWins, type QuickWin } from "@/components/quick-wins/quick-wins";
import { LicenseProvisioningPending } from "@/components/dashboard/license-provisioning-pending.client";
import { ServiceUnavailable } from "@/components/dashboard/service-unavailable";
import { RiskStrip } from "@/components/strips/risk-strip";
import { KpiStrip } from "@/components/strips/kpi-strip";
import { ScanStatusPill } from "@/components/strips/scan-status-pill.client";
import { HeroSkeleton } from "@/components/hero/hero-skeleton";
import { CanvaFooterCta } from "@/components/canva/canva-footer-cta";
import { PageH1 } from "@/components/dashboard/page-h1";
import { OverviewExecutiveBrief } from "@/components/dashboard/overview-executive-brief";
import { safeAuth } from "@/lib/auth-helper";
import { getOrgLicenseKey } from "@/lib/api-server";
import { loadOverviewData } from "./_data";
import { HeroData } from "./_hero-data";
import { ApiResponseError, type FinOpsOverview, type TimelinePoint, type FindingSummary } from "@/lib/api";
import {
  aggregateCostCoverage,
  costCoverageComplete,
  costIsStated,
} from "@/lib/findings/cost-state";

// Inc 7 chart islands — dynamic to keep RSC parent thin (Spec §9.4 rule 4).
// dynamic({ ssr: false }) is disallowed in Server Components on Next 15,
// so the 4 wrappers live in overview-dynamic-charts.client.ts.
import {
  FinopsDebtTimeline,
  SeverityDonut,
  FindingsTrend,
  ActivityFeed,
} from "./overview-dynamic-charts.client";

const EFFORT_TO_BUCKET: Record<string, QuickWin["effort"]> = {
  low: "Low",
  medium: "Med",
  high: "High",
};

const analyticsCardClass =
  "overflow-hidden border-border/80 bg-card/70 shadow-[0_18px_80px_rgba(15,23,42,0.18)] backdrop-blur";

function getRiskGrade(cost: number, openFindings: number): { grade: "A" | "B" | "C" | "D" | "F"; score: number } {
  if (openFindings === 0) return { grade: "A", score: 100 };
  if (cost < 500 && openFindings < 5) return { grade: "A", score: 92 };
  if (cost < 2000 && openFindings < 15) return { grade: "B", score: 78 };
  if (cost < 5000 && openFindings < 30) return { grade: "C", score: 62 };
  if (cost < 10000) return { grade: "D", score: 45 };
  return { grade: "F", score: 20 };
}

function isProvisioningRaceError(err: unknown): boolean {
  return (
    err instanceof ApiResponseError &&
    err.status === 401 &&
    err.path.startsWith("/api/v1/findings/") &&
    /invalid license key/i.test(err.message)
  );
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
    <div>
      <div>
        {/* Plan 4 Phase 3 Inc 13 Task 13.9 — cross-page H1 icon-prefix rule. */}
        <div className="flex items-center gap-3">
          <PageH1 icon="overview">FinOps Overview</PageH1>
          {/* D3 — live-scan status pill (pulsing dot reuses .mg-scan-pulse). */}
          <ScanStatusPill />
        </div>
        <p className="text-sm text-muted-foreground">
          Financial debt, risk posture, and cardinality intelligence.
        </p>
      </div>
    </div>
  );

  if (!licenseKey) {
    return (
      <div className="space-y-6">
        {headerBlock}
        <LicenseProvisioningPending />
      </div>
    );
  }

  let data;
  try {
    data = await loadOverviewData(licenseKey);
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(
      "[dashboard:overview] render fallback",
      JSON.stringify({
        route: "/overview",
        loader: "loadOverviewData",
        message: err instanceof Error ? err.message : String(err),
        status: err instanceof ApiResponseError ? err.status : undefined,
        path: err instanceof ApiResponseError ? err.path : undefined,
      }),
    );
    if (isProvisioningRaceError(err)) {
      return (
        <div className="space-y-6">
          {headerBlock}
          <LicenseProvisioningPending />
        </div>
      );
    }
    return (
      <div className="space-y-6">
        {headerBlock}
        <ServiceUnavailable surface="Overview" />
      </div>
    );
  }

  const overview: FinOpsOverview = data.overview;
  const timeline: TimelinePoint[] = data.timeline;
  const findings: FindingSummary[] = data.findings;

  const severityCounts = findings.reduce(
    (acc, f) => {
      if (f.severity in acc) acc[f.severity as keyof typeof acc]++;
      return acc;
    },
    { critical: 0, high: 0, medium: 0, low: 0 }
  );

  const { grade } = getRiskGrade(overview.total_estimated_cost, overview.open_findings_count);
  // Inc 7 derived series
  const findingsTrendSeries = timeline.map((point) => ({
    date: point.date,
    open: point.open_findings,
    resolved: point.resolved_findings,
  }));
  const costTrendSeries = timeline.map((point) => ({
    date: point.date,
    totalCost: point.total_cost,
    findingCount: point.open_findings,
    withheldCount: point.open_cost_withheld_count,
    unknownCount: point.open_cost_unknown_count,
  }));
  const findingsTrendAnnotations: { date: string; label: string }[] = [];
  const quickWinItems: QuickWin[] = findings.slice(0, 25).map((f) => ({
    id: f.id,
    ruleId: f.rule_id,
    title: f.message,
    savedPerMo: f.estimated_monthly_cost ?? 0,
    costWithheld: f.cost_withheld,
    effort: EFFORT_TO_BUCKET[(f.fix_effort ?? "medium").toLowerCase()] ?? "Med",
    findingId: f.id,
  }));

  const portfolioCostCoverage = aggregateCostCoverage({
    knownTotal: overview.total_estimated_cost,
    totalCount: overview.open_findings_count,
    withheldCount: overview.open_cost_withheld_count,
    unknownCount: overview.open_cost_unknown_count,
  });
  const portfolioCostIncomplete = !costCoverageComplete(portfolioCostCoverage);
  const statedFindings = findings.filter(costIsStated);

  // Task 6.10 — Canva footer CTA deck payload.
  // This task proves the footer renders + wires the click → share API.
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
    topWasters: statedFindings.slice(0, 3).map((f, i) => ({
      rank: i + 1,
      ruleId: f.rule_id,
      title: f.message,
      monthlySavings: f.estimated_monthly_cost ?? 0,
    })),
  };

  return (
    <OverviewAnimations>
      <div className="space-y-6">
        {/* Header */}
        <AnimateSection delay={0}>{headerBlock}</AnimateSection>

        {/* Plan 4 Phase 3 Inc 13 Task 13.5 — the vertical stack carries
            explicit `data-testid="overview-section-*"` markers so the ordering
            is verifiable. Sections: hero, risk-strip, kpi-strip, severity-donut,
            findings-trend, live-activity, quick-wins, canva-footer. */}

        {/* Hero: streamed dynamic subtree behind Suspense. PPR-ready. */}
        <AnimateSection delay={0.04} data-testid="overview-section-hero">
          <Suspense fallback={<HeroSkeleton />}>
            <HeroData />
          </Suspense>
        </AnimateSection>

        <AnimateSection delay={0.06}>
          <OverviewExecutiveBrief
            overview={overview}
            findings={findings}
          />
        </AnimateSection>

        {/* Risk + KPI Strips (static shell — instant, PPR-eligible) */}
        <AnimateSection delay={0.08} data-testid="overview-section-risk-strip">
          <RiskStrip
            grade={grade}
            gradeDelta={0}
            policyPassRate={overview.policy_pass_rate}
            policyPassDelta={0}
            activeFindings={overview.open_findings_count}
            activeFindingsDelta={0}
          />
        </AnimateSection>

        <AnimateSection delay={0.12} data-testid="overview-section-kpi-strip">
          <KpiStrip
            totalScans={overview.total_scans}
            openFindings={overview.open_findings_count}
            resolved={overview.resolved_findings_count}
            teams={overview.team_count}
            suppressed={overview.suppressed_count}
            deltas={{ scans: "", open: "", resolved: "", teams: "", suppressed: "" }}
          />
        </AnimateSection>

        {/* Charts Duo — Inc 7 Tasks 7.1 + 7.2 (severity-donut is section 4) */}
        <AnimateSection delay={0.24} data-testid="overview-section-severity-donut">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1.4fr_1fr]">
            <Card className={analyticsCardClass}>
              <CardHeader>
                <CardTitle className="text-base">Open Cost by Scan Date (30d)</CardTitle>
                <p className="text-xs text-muted-foreground">
                  Current open-cost subtotal grouped by scan upload date; not point-in-time posture
                </p>
              </CardHeader>
              <CardContent>
                <FinopsDebtTimeline data={costTrendSeries} />
              </CardContent>
            </Card>
            <Card className={analyticsCardClass}>
              <CardHeader>
                <CardTitle className="text-base">Findings by Severity</CardTitle>
              </CardHeader>
              <CardContent>
                <SeverityDonut data={severityCounts} />
              </CardContent>
            </Card>
          </div>
        </AnimateSection>

        {/* Findings Trend — Inc 7 Task 7.3 (full-width, section 6) */}
        <AnimateSection delay={0.30} data-testid="overview-section-findings-trend">
          <Card className={`w-full ${analyticsCardClass}`}>
            <CardHeader>
              <CardTitle className="text-base">Remediation Trend</CardTitle>
              <p className="text-xs text-muted-foreground">Open vs resolved owner work over time</p>
            </CardHeader>
            <CardContent>
              <FindingsTrend data={findingsTrendSeries} annotations={findingsTrendAnnotations} />
            </CardContent>
          </Card>
        </AnimateSection>

        {/* Live Activity — Inc 7 Task 7.4 (section 7) */}
        <AnimateSection delay={0.36} data-testid="overview-section-live-activity">
          <Card className={analyticsCardClass}>
            <CardHeader><CardTitle className="text-base">Live Activity</CardTitle></CardHeader>
            <CardContent className="p-0">
              {/* Audit batch rank=15 — was /api/ticker/stream which emits
                  `event: tick` named frames the ActivityFeed could not
                  consume. /api/activity/stream emits unnamed ActivityEvent
                  frames matching the component's onmessage contract. */}
              <ActivityFeed streamUrl="/api/activity/stream" />
            </CardContent>
          </Card>
        </AnimateSection>

        {/* Quick Wins — Inc 7 Task 7.5 (section 8) */}
        {quickWinItems.length > 0 && (
          <AnimateSection delay={0.44} data-testid="overview-section-quick-wins">
            <Card>
              <CardHeader><CardTitle className="text-base">Quick Wins</CardTitle></CardHeader>
              <CardContent className="p-0">
                <QuickWins items={quickWinItems} />
              </CardContent>
            </Card>
          </AnimateSection>
        )}

        {/* Task 6.10 + Inc 13 Task 13.13 — Canva footer CTA (section 9).
            The CanvaFooterCta component owns its own `data-testid` and
            short-circuits to `null` when NEXT_PUBLIC_FEATURE_CANVA != '1'. */}
        <AnimateSection delay={0.52}>
          <CanvaFooterCta
            deck={canvaDeck}
            disabledReason={portfolioCostIncomplete ? "Canva export unavailable while portfolio cost coverage is incomplete." : undefined}
          />
        </AnimateSection>
      </div>
    </OverviewAnimations>
  );
}
