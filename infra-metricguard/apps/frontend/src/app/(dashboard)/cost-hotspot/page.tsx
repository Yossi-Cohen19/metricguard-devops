export const dynamic = "force-dynamic";

import Link from "next/link";
import { ArrowRight, Github, Terminal } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { fetchByRepository, type RepositoryCost } from "@/lib/api";
import { safeAuth } from "@/lib/auth-helper";
import { CostHotspotTreemap } from "@/components/charts/cost-hotspot-treemap.client";
import { CostHotspotStats } from "@/components/charts/cost-hotspot-stats.client";
import { EmptyState } from "@/components/dashboard/empty-state";
import { PageH1 } from "@/components/dashboard/page-h1";
import {
  aggregateCostCoverage,
  costCoverageComplete,
  costCoverageText,
} from "@/lib/findings/cost-state";
import { buildHotspotRects } from "./build-hotspot-rects";

async function getLicenseKey(): Promise<string | null> {
  try {
    const { getOrgLicenseKey } = await import("@/lib/api-server");
    return await getOrgLicenseKey();
  } catch {
    return null;
  }
}

async function loadRepos(licenseKey: string): Promise<RepositoryCost[] | null> {
  try {
    return await fetchByRepository(licenseKey);
  } catch {
    return null;
  }
}

function CostHotspotHeader() {
  return (
    <div>
      {/* Plan 4 Phase 3 Inc 13 Task 13.9 — cross-page H1 icon-prefix rule. */}
      <PageH1
        icon="cost-hotspot"
        className="flex items-center gap-2 text-2xl font-semibold"
      >
        Cost Hotspot
      </PageH1>
      <p className="text-sm text-muted-foreground">
        Each cell is a repository. Area = stated monthly cost. Color = severity density.
      </p>
    </div>
  );
}

function CostHotspotEmptyState() {
  const cells = [
    "col-span-3 row-span-2 bg-mg-density-1/70",
    "col-span-2 row-span-3 bg-mg-density-3/75",
    "col-span-3 row-span-1 bg-mg-density-clean/65",
    "col-span-2 row-span-2 bg-mg-density-5/80",
    "col-span-3 row-span-2 bg-mg-density-2/70",
    "col-span-2 row-span-1 bg-mg-density-clean/65",
  ];

  return (
    <Card className="overflow-hidden border-dashed">
      <CardContent className="grid gap-8 p-6 lg:grid-cols-[minmax(0,0.9fr)_360px] lg:items-center">
        <div className="space-y-5">
          <div className="flex h-12 w-12 items-center justify-center rounded-full border border-primary/20 bg-primary/10">
            <Terminal aria-hidden="true" className="h-5 w-5 text-primary" />
          </div>
          <div>
            <p className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
              Repository heat map
            </p>
            <h2 className="mt-2 text-2xl font-semibold tracking-tight">
              Upload one scan to map waste by repository.
            </h2>
            <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted-foreground">
              Cost Hotspot turns uploaded findings into an area-weighted treemap:
              larger cells carry more monthly waste, brighter cells carry higher severity density.
            </p>
          </div>

          <pre className="max-w-xl rounded-lg border bg-muted/40 px-4 py-3 text-left font-mono text-xs leading-relaxed text-foreground/90">
            <span className="text-muted-foreground">$ </span>metricguard scan . --upload \
            {"\n  "}--license-key $MG_LICENSE_KEY
          </pre>

          <div className="flex flex-col gap-3 sm:flex-row">
            <Button asChild size="sm" className="gap-2">
              <Link href="/settings#license-key">
                Get license key
                <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
              </Link>
            </Button>
            <Button asChild size="sm" variant="outline" className="gap-2 border-primary/40 text-primary hover:bg-primary/10">
              <Link href="/preview">
                View public demo
                <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
              </Link>
            </Button>
            <Button asChild size="sm" variant="ghost" className="gap-2 border border-border text-foreground/80 sm:border-0 sm:text-foreground">
              <a
                href="https://github.com/Yossi-Cohen19/MetricGuard#github-action"
                target="_blank"
                rel="noopener noreferrer"
              >
                <Github aria-hidden="true" className="h-3.5 w-3.5" />
                GitHub Action
              </a>
            </Button>
          </div>
        </div>

        <div aria-hidden="true" className="rounded-xl border border-white/10 bg-background/50 p-4">
          <div className="mb-3 flex items-center justify-between">
            <span className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
              Preview
            </span>
            <span className="rounded border border-white/10 bg-white/[0.03] px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
              awaiting scan
            </span>
          </div>
          <div className="grid h-56 grid-cols-7 grid-rows-5 gap-2">
            {cells.map((cell, index) => (
              <div key={index} className={`rounded-md border border-white/10 ${cell}`} />
            ))}
          </div>
          <div className="mt-3 flex items-center gap-3 text-[10px] uppercase tracking-wider text-muted-foreground">
            <span className="inline-block h-2.5 w-2.5 rounded bg-mg-density-clean" />
            clean
            <span className="inline-block h-2.5 w-2.5 rounded bg-mg-density-3" />
            medium
            <span className="inline-block h-2.5 w-2.5 rounded bg-mg-density-5" />
            critical
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

export default async function CostHotspotPage() {
  try {
    return await renderCostHotspotPage();
  } catch {
    return (
      <div className="space-y-6 p-6">
        <CostHotspotHeader />
        <CostHotspotEmptyState />
      </div>
    );
  }
}

async function renderCostHotspotPage() {
  await safeAuth();
  const licenseKey = await getLicenseKey();

  if (!licenseKey) {
    return (
      <div className="space-y-6 p-6">
        <CostHotspotHeader />
        <EmptyState variant="no-license" pending />
      </div>
    );
  }

  const repos = await loadRepos(licenseKey);
  if (!repos || repos.length === 0) {
    return (
      <div className="space-y-6 p-6">
        <CostHotspotHeader />
        <CostHotspotEmptyState />
      </div>
    );
  }

  const rects = buildHotspotRects(repos, { width: 800, height: 400 });
  const portfolioCoverage = aggregateCostCoverage({
    knownTotal: rects.reduce((sum, rect) => sum + rect.totalCost, 0),
    knownCount: rects.reduce((sum, rect) => sum + rect.coverage.knownCount, 0),
    totalCount: rects.reduce((sum, rect) => sum + rect.coverage.totalCount, 0),
    withheldCount: rects.reduce((sum, rect) => sum + rect.coverage.withheldCount, 0),
    unknownCount: rects.reduce((sum, rect) => sum + rect.coverage.unknownCount, 0),
  });

  return (
    <div className="space-y-6 p-6">
      <CostHotspotHeader />
      <CostHotspotStats repos={repos} />
      {!costCoverageComplete(portfolioCoverage) && (
        <div
          className="rounded-lg border border-warning/30 bg-warning/5 px-4 py-3 text-sm text-foreground"
          role="status"
          data-testid="cost-hotspot-coverage-disclosure"
        >
          <span className="font-medium">Cost coverage: </span>
          {costCoverageText(
            `$${portfolioCoverage.knownTotal.toLocaleString("en-US")}`,
            portfolioCoverage,
          )}
          <span className="text-muted-foreground">
            {" "}Treemap area uses stated known subtotals only; repositories without area remain listed.
          </span>
        </div>
      )}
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
    </div>
  );
}
