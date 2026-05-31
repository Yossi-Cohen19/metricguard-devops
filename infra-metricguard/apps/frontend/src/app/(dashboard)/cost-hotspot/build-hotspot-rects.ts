import type { RepositoryCost } from "@/lib/api";
import { layoutTreemap, type TreemapInput, type TreemapRect } from "@/lib/treemap/layout";

/**
 * Pure transform: RepositoryCost[] -> TreemapRect[].
 *
 * Co-located with the cost-hotspot RSC route but kept in a separate module so
 * Next.js's strict page-export validator does not see it as an extra export
 * from `page.tsx` (only `default` / `dynamic` / `metadata` / etc. are allowed).
 */
export function buildHotspotRects(
  repos: RepositoryCost[],
  opts: { width: number; height: number },
): TreemapRect[] {
  const inputs: TreemapInput[] = repos.map((r) => ({
    repository: r.repository,
    totalCost: r.total_cost,
    findingCount: r.finding_count,
    criticalCount: r.critical_count,
    highCount: r.high_count,
  }));
  return layoutTreemap(inputs, opts);
}
