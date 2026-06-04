import { notFound } from "next/navigation";
import { Hero } from "@/components/hero/hero";
import { RiskStrip } from "@/components/strips/risk-strip";
import { KpiStrip } from "@/components/strips/kpi-strip";
import { HERO_FIXTURE } from "../../../../tests/a11y/fixtures/hero-mock-overview";
import { isDevtestAccessible } from "../_gate";

export const dynamic = "force-dynamic";

export default function TestOverviewPage() {
  if (!isDevtestAccessible()) notFound();
  return (
    <main className="min-h-screen bg-neutral-950 p-6 space-y-6">
      <h1 className="text-2xl font-bold tracking-tight text-neutral-100">FinOps Overview</h1>
      <Hero variant="happy" finding={HERO_FIXTURE} totalFindings={47} demoMode={false} />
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
