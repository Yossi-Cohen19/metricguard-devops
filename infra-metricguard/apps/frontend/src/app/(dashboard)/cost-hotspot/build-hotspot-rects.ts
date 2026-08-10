import type { RepositoryCost } from "@/lib/api";
import {
  aggregateCostCoverage,
  type CostCoverage,
} from "@/lib/findings/cost-state";
import { layoutTreemap, type TreemapInput, type TreemapRect } from "@/lib/treemap/layout";

export function repositoryCostCoverage(repo: RepositoryCost): CostCoverage {
  const coverage = aggregateCostCoverage({
    knownTotal: repo.total_cost,
    totalCount: repo.finding_count,
    withheldCount: repo.cost_withheld_count,
    unknownCount: repo.cost_unknown_count,
  });

  // Numeric aggregate fields can be stale during a partial deploy. Coverage is
  // the authority: with no known rows there is no stated subtotal to size or
  // add, even if the wire payload still contains a positive number.
  return coverage.knownCount === 0 && coverage.knownTotal !== 0
    ? { ...coverage, knownTotal: 0 }
    : coverage;
}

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
  const inputs: TreemapInput[] = repos.map((r) => {
    const coverage = repositoryCostCoverage(r);
    return {
      repository: r.repository,
      // Rectangle area is the stated known subtotal only. Zero remains zero;
      // unavailable repositories are disclosed outside the treemap geometry.
      totalCost: coverage.knownTotal,
      findingCount: r.finding_count,
      criticalCount: r.critical_count,
      highCount: r.high_count,
      coverage,
    };
  });
  return layoutTreemap(inputs, opts);
}
