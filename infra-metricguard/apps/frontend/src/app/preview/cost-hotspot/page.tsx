// Public preview of the Cost Hotspot page — sample repository cost data.
//
// D2 — fixture-backed mount point for the count-up stat cells + rank-ordered
// treemap cell reveal, with no safeAuth / no license gate (mirrors
// src/app/preview/findings/page.tsx). Same shape /cost-hotspot receives from
// the SaaS API (RepositoryCost[] → buildHotspotRects → CostHotspotTreemap).
import Link from "next/link";
import { ArrowRight, Shield } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import type { RepositoryCost } from "@/lib/api";
import { CostHotspotStats } from "@/components/charts/cost-hotspot-stats.client";
import { CostHotspotTreemap } from "@/components/charts/cost-hotspot-treemap.client";
import { buildHotspotRects } from "@/app/(dashboard)/cost-hotspot/build-hotspot-rects";

export const metadata = {
  title: "MetricGuard — Cost Hotspot Preview",
  description: "Sample repository cost treemap weighted by monthly waste and severity density.",
  robots: { index: false, follow: false },
};

// Varied total_cost / finding_count / critical_count / high_count so the
// treemap shows a spread of cell sizes and density buckets (clean → critical).
const repos: RepositoryCost[] = [
  { repository: "acme/payments-ledger", total_cost: 8200, cost_withheld_count: 0, cost_unknown_count: 0, finding_count: 42, critical_count: 12, high_count: 18 },
  { repository: "acme/telemetry-ingest", total_cost: 4600, cost_withheld_count: 0, cost_unknown_count: 0, finding_count: 24, critical_count: 4, high_count: 9 },
  { repository: "acme/edge-router", total_cost: 3100, cost_withheld_count: 0, cost_unknown_count: 0, finding_count: 17, critical_count: 1, high_count: 6 },
  { repository: "acme/identity-api", total_cost: 1850, cost_withheld_count: 0, cost_unknown_count: 0, finding_count: 11, critical_count: 0, high_count: 3 },
  { repository: "acme/order-service", total_cost: 1240, cost_withheld_count: 0, cost_unknown_count: 0, finding_count: 8, critical_count: 0, high_count: 1 },
  { repository: "acme/notifications", total_cost: 620, cost_withheld_count: 0, cost_unknown_count: 0, finding_count: 4, critical_count: 0, high_count: 0 },
  { repository: "acme/infra-configs", total_cost: 280, cost_withheld_count: 0, cost_unknown_count: 0, finding_count: 2, critical_count: 0, high_count: 0 },
];

const rects = buildHotspotRects(repos, { width: 800, height: 400 });

export default function PreviewCostHotspotPage() {
  return (
    <div className="min-h-screen bg-background">
      <div className="sticky top-0 z-30 border-b border-warning/20 bg-warning/5 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3 text-sm">
          <div className="flex items-center gap-2 text-warning">
            <Shield aria-hidden="true" className="h-4 w-4" />
            <span className="font-medium">Preview Mode</span>
            <span className="text-muted-foreground">· sample cost data — sign up to map your own repos.</span>
          </div>
          <Button asChild size="sm" className="gap-2">
            <Link href="/sign-up">
              Get started
              <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
            </Link>
          </Button>
        </div>
      </div>

      <div className="mx-auto max-w-7xl space-y-6 px-4 py-6">
        <div>
          <h1 className="text-2xl font-semibold">Cost Hotspot</h1>
          <p className="text-sm text-muted-foreground">
            Each cell is a repository. Area = stated monthly cost. Color = severity density.
          </p>
        </div>

        <CostHotspotStats repos={repos} />

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Where the waste lives</CardTitle>
          </CardHeader>
          <CardContent>
            <CostHotspotTreemap rects={rects} height={420} />
            <div className="mt-4 flex items-center gap-3 text-xs text-muted-foreground">
              <span
                className="inline-block h-3 w-3 rounded"
                style={{ background: "hsl(var(--mg-density-clean))" }}
                aria-hidden
              />{" "}
              clean
              <span
                className="inline-block h-3 w-3 rounded"
                style={{ background: "hsl(var(--mg-density-1))" }}
                aria-hidden
              />{" "}
              low
              <span
                className="inline-block h-3 w-3 rounded"
                style={{ background: "hsl(var(--mg-density-3))" }}
                aria-hidden
              />{" "}
              medium
              <span
                className="inline-block h-3 w-3 rounded"
                style={{ background: "hsl(var(--mg-density-5))" }}
                aria-hidden
              />{" "}
              critical
            </div>
          </CardContent>
        </Card>

        <Card className="border-primary/20 bg-primary/5">
          <CardContent className="flex flex-col items-center gap-4 py-10 text-center">
            <h2 className="text-2xl font-bold tracking-tight">Map your own waste by repository</h2>
            <p className="max-w-xl text-sm text-muted-foreground">
              Run <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">metricguard scan . --upload</code>{" "}
              and your repositories populate this treemap, weighted by monthly cost and severity density.
            </p>
            <Button asChild size="lg" className="gap-2">
              <Link href="/sign-up">
                Get started
                <ArrowRight aria-hidden="true" className="h-4 w-4" />
              </Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
