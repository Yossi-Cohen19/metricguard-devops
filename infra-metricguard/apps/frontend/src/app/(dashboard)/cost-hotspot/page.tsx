export const dynamic = "force-dynamic";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { fetchByRepository, type RepositoryCost } from "@/lib/api";
import { safeAuth } from "@/lib/auth-helper";
import { CostHotspotTreemap } from "@/components/charts/cost-hotspot-treemap.client";
import { EmptyState } from "@/components/dashboard/empty-state";
import { PageH1 } from "@/components/dashboard/page-h1";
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
        Each cell is a repository. Area = monthly cost. Color = severity density.
      </p>
    </div>
  );
}

export default async function CostHotspotPage() {
  try {
    return await renderCostHotspotPage();
  } catch {
    return (
      <div className="space-y-6 p-6">
        <CostHotspotHeader />
        <EmptyState variant="no-scans" previewHref="/preview" />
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
        <EmptyState variant="no-scans" previewHref="/preview" />
      </div>
    );
  }

  const rects = buildHotspotRects(repos, { width: 800, height: 400 });

  return (
    <div className="space-y-6 p-6">
      <CostHotspotHeader />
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
