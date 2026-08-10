import { hierarchy, treemap, treemapSquarify } from 'd3-hierarchy';
import type { CostCoverage } from '@/lib/findings/cost-state';

export interface TreemapInput {
  repository: string;
  totalCost: number;
  findingCount: number;
  criticalCount: number;
  highCount: number;
  coverage: CostCoverage;
}

export interface TreemapRect extends TreemapInput {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  densityBucket: 0 | 1 | 2 | 3 | 4 | 5;
}

export interface LayoutOptions {
  width: number;
  height: number;
}

export function severityDensityBucket(input: Pick<TreemapInput, 'findingCount' | 'criticalCount' | 'highCount'>): 0 | 1 | 2 | 3 | 4 | 5 {
  if (input.findingCount === 0) return 0;
  const severeRatio = (input.criticalCount + input.highCount * 0.5) / input.findingCount;
  if (severeRatio >= 0.5) return 5;
  if (severeRatio >= 0.3) return 4;
  if (severeRatio >= 0.15) return 3;
  if (severeRatio >= 0.05) return 2;
  return 1;
}

export function layoutTreemap(inputs: TreemapInput[], opts: LayoutOptions): TreemapRect[] {
  if (inputs.length === 0) return [];

  // d3-hierarchy requires a root node; we synthesise one and put the repos as leaves.
  const root = hierarchy<{ children?: TreemapInput[] } & Partial<TreemapInput>>({ children: inputs })
    .sum((d) => ('totalCost' in d ? (d.totalCost ?? 0) : 0))
    // Deterministic order: largest first, then alphabetical tiebreak.
    .sort((a, b) => (b.value ?? 0) - (a.value ?? 0) || ((a.data as TreemapInput).repository ?? '').localeCompare((b.data as TreemapInput).repository ?? ''));

  treemap<{ children?: TreemapInput[] } & Partial<TreemapInput>>()
    .tile(treemapSquarify)
    .size([opts.width, opts.height])
    .paddingInner(2)
    .round(true)(root);

  return (root.leaves() as unknown as Array<{ data: TreemapInput; x0: number; y0: number; x1: number; y1: number }>).map((leaf) => ({
    ...leaf.data,
    x0: leaf.x0,
    y0: leaf.y0,
    x1: leaf.x1,
    y1: leaf.y1,
    densityBucket: severityDensityBucket(leaf.data),
  }));
}
