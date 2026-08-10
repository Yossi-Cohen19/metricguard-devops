// Public, unauthenticated demo of the dashboard. Lets prospects browse the UI
// before signing up. Frozen sample data — no API calls, no Clerk dependency.
//
// Whitelisted in middleware.ts via /preview(.*).
import Link from "next/link";
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowRight,
  CheckCircle2,
  DollarSign,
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
import { HotspotChart } from "@/components/dashboard/hotspot-chart";
import { SeverityDonut } from "@/components/dashboard/severity-donut";

export const metadata = {
  title: "MetricGuard — Live Preview",
  description:
    "Browse a sample MetricGuard FinOps dashboard with cardinality findings, team leaderboards, and cost impact charts.",
  robots: { index: false, follow: false },
};

const overview = {
  total_estimated_cost: 4280,
  potential_savings: 4280,
  resolved_savings: 1740,
  open_findings_count: 23,
  resolved_findings_count: 184,
  suppressed_count: 12,
  total_scans: 1247,
  team_count: 6,
  policy_pass_rate: 0.72,
};

const timeline = [
  { date: "2026-03-01", open_findings: 28, open_cost_withheld_count: 0, open_cost_unknown_count: 0, resolved_findings: 4, suppressed_count: 6, total_cost: 5_100 },
  { date: "2026-03-08", open_findings: 24, open_cost_withheld_count: 0, open_cost_unknown_count: 0, resolved_findings: 8, suppressed_count: 8, total_cost: 4_900 },
  { date: "2026-03-15", open_findings: 19, open_cost_withheld_count: 0, open_cost_unknown_count: 0, resolved_findings: 13, suppressed_count: 9, total_cost: 4_500 },
  { date: "2026-03-22", open_findings: 15, open_cost_withheld_count: 0, open_cost_unknown_count: 0, resolved_findings: 18, suppressed_count: 11, total_cost: 4_300 },
  { date: "2026-03-29", open_findings: 12, open_cost_withheld_count: 0, open_cost_unknown_count: 0, resolved_findings: 22, suppressed_count: 12, total_cost: 4_280 },
];

const hotspots = [
  { repository: "payments-ledger", critical_count: 5, high_count: 8, estimated_cost: 1420 },
  { repository: "telemetry-ingest", critical_count: 3, high_count: 6, estimated_cost: 980 },
  { repository: "identity-api", critical_count: 2, high_count: 5, estimated_cost: 720 },
  { repository: "edge-router", critical_count: 1, high_count: 4, estimated_cost: 540 },
  { repository: "order-service", critical_count: 2, high_count: 2, estimated_cost: 380 },
];

const severityCounts = { critical: 8, high: 15, medium: 12, low: 6 };

export default function PreviewPage() {
  const score = 62;
  const grade = "C";
  const gradeColors: Record<string, string> = {
    A: "text-severity-resolved",
    B: "text-severity-low",
    C: "text-severity-medium",
    D: "text-severity-high",
    F: "text-severity-critical",
  };

  return (
    <div className="min-h-screen bg-background">
      {/* Sticky preview banner */}
      <div className="sticky top-0 z-30 border-b border-warning/20 bg-warning/5 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3 text-sm">
          <div className="flex items-center gap-2 text-warning">
            <Shield className="h-4 w-4" aria-hidden="true" />
            <span className="font-medium">Preview Mode</span>
            <span className="text-muted-foreground">
              · this is sample data — sign up to see your own findings.
            </span>
          </div>
          <Button asChild size="sm" className="gap-2">
            <Link href="/sign-up">
              Get started
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </Button>
        </div>
      </div>

      <div className="mx-auto max-w-7xl space-y-6 px-4 py-6">
        {/* Header */}
        <div>
          <h1 className="text-2xl font-bold tracking-tight">FinOps Overview · Preview</h1>
          <p className="text-sm text-muted-foreground">
            Financial debt, risk posture, and cardinality intelligence from a sample organisation.
          </p>
        </div>

        {/* Hero: Risk Score + FinOps Impact */}
        <div className="grid gap-6 lg:grid-cols-5">
          <Card className="lg:col-span-2 mesh-gradient relative overflow-hidden">
            <CardContent className="flex items-center justify-center py-8">
              <div className="text-center">
                <SecurityScore score={score} trend={5} />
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
                    <div className="flex items-center gap-1 text-severity-resolved text-sm">
                      <ArrowDownRight aria-hidden="true" className="h-4 w-4" />
                      <span>${overview.resolved_savings.toLocaleString()} saved</span>
                    </div>
                    <Badge variant="outline" className="mt-2">
                      {Math.round(overview.policy_pass_rate * 100)}% Policy Pass Rate
                    </Badge>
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

        {/* Stats Strip */}
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <KPI title="Total Scans" value={overview.total_scans.toLocaleString()} icon={Shield} />
          <KPI title="Open Findings" value={overview.open_findings_count.toString()} icon={AlertTriangle} variant="warning" />
          <KPI title="Resolved" value={overview.resolved_findings_count.toString()} icon={CheckCircle2} variant="success" />
          <KPI title="Teams" value={overview.team_count.toString()} icon={Users} />
          <KPI title="Suppressed" value={overview.suppressed_count.toString()} icon={ShieldCheck} />
        </div>

        {/* Charts Row */}
        <div className="grid gap-6 lg:grid-cols-5">
          <Card className="lg:col-span-3">
            <CardHeader>
              <CardTitle className="text-base">FinOps Debt Timeline (30d)</CardTitle>
              <p className="text-xs text-muted-foreground">Active waste and resolution trend over time</p>
            </CardHeader>
            <CardContent>
              <CostImpactChart data={timeline} />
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

        {/* Scan Trends Row */}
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
              <CardTitle className="text-base">Cost by Repository</CardTitle>
              <p className="text-xs text-muted-foreground">Repositories with highest estimated monthly waste</p>
            </CardHeader>
            <CardContent>
              <HotspotChart data={hotspots} />
            </CardContent>
          </Card>
        </div>

        {/* Bottom CTA */}
        <Card className="border-primary/20 bg-primary/5">
          <CardContent className="flex flex-col items-center gap-4 py-10 text-center">
            <h2 className="text-2xl font-bold tracking-tight">Ready to scan your real repos?</h2>
            <p className="max-w-xl text-sm text-muted-foreground">
              Sign up, install the CLI, and run{" "}
              <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">
                metricguard scan . --upload
              </code>
              . Findings, FinOps debt, and CODEOWNERS leaderboards populate in seconds.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button asChild size="lg" className="gap-2">
                <Link href="/sign-up">
                  Get started
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </Button>
              <Button asChild size="lg" variant="outline">
                <Link href="/">Back to landing page</Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
