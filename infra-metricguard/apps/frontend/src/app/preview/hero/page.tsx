import { Hero } from "@/components/hero/hero";
import { SYNTHETIC_HERO_FINDING } from "@/lib/hero/synthetic-finding";

export const metadata = {
  title: "MetricGuard — Hero Preview",
  description: "Fixture-backed preview target for MetricGuard hero screenshots.",
  robots: { index: false, follow: false },
};

type PageProps = {
  searchParams: Promise<{ demo?: string; scan?: string }>;
};

export default async function PreviewHeroPage({ searchParams }: PageProps) {
  const { demo } = await searchParams;
  const demoMode = demo === "1";

  return (
    <div
      data-hero-ready="true"
      className="min-h-screen bg-background p-6 text-foreground"
    >
      <Hero
        variant="happy"
        finding={SYNTHETIC_HERO_FINDING}
        totalFindings={47}
        demoMode={demoMode}
        demoData={demoMode}
      />
    </div>
  );
}
