import { notFound } from "next/navigation";
import { Hero } from "@/components/hero/hero";
import { HeroSkeleton } from "@/components/hero/hero-skeleton";
import { HERO_FIXTURE } from "../../../../tests/a11y/fixtures/hero-mock-overview";
import { isDevtestAccessible } from "../_gate";

export const dynamic = "force-dynamic";

export default async function TestHeroPage({
  searchParams,
}: {
  searchParams: Promise<{ variant?: string }>;
}) {
  if (!isDevtestAccessible()) notFound();
  const { variant = "happy" } = await searchParams;
  if (variant === "loading") return <HeroSkeleton />;
  if (variant === "no-scans") return <Hero variant="no-scans" />;
  if (variant === "all-clean")
    return <Hero variant="all-clean" savedThisQuarter={12_340} lastScanRelative="2h ago" />;
  return <Hero variant="happy" finding={HERO_FIXTURE} totalFindings={47} demoMode={false} />;
}
