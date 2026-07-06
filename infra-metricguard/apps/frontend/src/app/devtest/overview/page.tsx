import { notFound } from "next/navigation";
import { Hero } from "@/components/hero/hero";
import { RiskStrip } from "@/components/strips/risk-strip";
import { KpiStrip } from "@/components/strips/kpi-strip";
import { HERO_FIXTURE } from "../../../../tests/a11y/fixtures/hero-mock-overview";
import { isDevtestAccessible } from "../_gate";

export const dynamic = "force-dynamic";

export default async function TestOverviewPage({
  searchParams,
}: {
  searchParams: Promise<{ scenario?: string }>;
}) {
  if (!isDevtestAccessible()) notFound();
  const { scenario = "single" } = await searchParams;
  const rankedFindings = scenario === "multi"
    ? [
        { ...HERO_FIXTURE, id: "f_fixture_1", monthlyCost: 5_000, costMath: "100,000 values x $0.05/series/mo = $5,000/mo", vendor: "Datadog", ruleId: "MG-GO-SSA-004" },
        { ...HERO_FIXTURE, id: "f_fixture_2", monthlyCost: 650, ruleId: "MG-PY-001", file: "acme-platform/api/handlers.py", language: "python" },
        { ...HERO_FIXTURE, id: "f_fixture_3", monthlyCost: 325, costMath: "50,000 values x $0.0065/series/mo = $325/mo", ruleId: "MG-TS-SSA-007", file: "acme-platform/web/metrics.ts", language: "typescript" },
      ]
    : [HERO_FIXTURE];
  return (
    <main className="min-h-screen bg-background p-6 space-y-6 text-foreground">
      <h1 className="text-2xl font-bold tracking-tight">FinOps Overview</h1>
      <Hero
        variant="happy"
        finding={rankedFindings[0]}
        rankedFindings={rankedFindings}
        totalFindings={rankedFindings.length}
        demoMode={false}
      />
      <RiskStrip
        grade="B"
        gradeDelta={+1}
        policyPassRate={0.87}
        policyPassDelta={+0.02}
        savedThisQuarter={48_320}
        shippedFixes={31}
        activeFindings={47}
        activeFindingsDelta={-8}
      />
      <KpiStrip
        totalScans={1284}
        openFindings={47}
        resolved={219}
        teams={6}
        suppressed={3}
        deltas={{
          scans: "+42 this week",
          open: "-8 today",
          resolved: "+12 this week",
          teams: "+1 this month",
          suppressed: "0 today",
        }}
      />
    </main>
  );
}
