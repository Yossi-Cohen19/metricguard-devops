import { notFound } from "next/navigation";
import { Hero } from "@/components/hero/hero";
import { HeroSkeleton } from "@/components/hero/hero-skeleton";
import { HERO_FIXTURE } from "../../../../tests/a11y/fixtures/hero-mock-overview";
import { isDevtestAccessible } from "../_gate";

export const dynamic = "force-dynamic";

export default async function TestHeroPage({
  searchParams,
}: {
  searchParams: Promise<{ variant?: string; scenario?: string }>;
}) {
  if (!isDevtestAccessible()) notFound();
  const { variant = "happy", scenario = "single" } = await searchParams;
  if (variant === "loading") return <HeroSkeleton />;
  if (variant === "no-scans") return <Hero variant="no-scans" />;
  if (variant === "all-clean")
    return <Hero variant="all-clean" savedThisQuarter={12_340} lastScanRelative="2h ago" />;
  const rankedFindings = scenario === "multi"
    ? [
        { ...HERO_FIXTURE, id: "f_fixture_1", monthlyCost: 5_000, costMath: "100,000 values x $0.05/series/mo = $5,000/mo", vendor: "Datadog", ruleId: "MG-GO-SSA-004" },
        { ...HERO_FIXTURE, id: "f_fixture_2", monthlyCost: 650, ruleId: "MG-PY-001", file: "acme-platform/api/handlers.py", language: "python" },
        { ...HERO_FIXTURE, id: "f_fixture_3", monthlyCost: 325, costMath: "50,000 values x $0.0065/series/mo = $325/mo", ruleId: "MG-TS-SSA-007", file: "acme-platform/web/metrics.ts", language: "typescript" },
      ]
    : [HERO_FIXTURE];
  return (
    <Hero
      variant="happy"
      finding={rankedFindings[0]}
      rankedFindings={rankedFindings}
      totalFindings={rankedFindings.length}
      demoMode={false}
    />
  );
}
