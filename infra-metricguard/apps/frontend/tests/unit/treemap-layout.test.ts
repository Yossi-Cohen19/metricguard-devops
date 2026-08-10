import { describe, it, expect } from 'vitest';
import { layoutTreemap, severityDensityBucket, type TreemapInput } from '@/lib/treemap/layout';

const SAMPLE: TreemapInput[] = [
  { repository: 'acme/billing', totalCost: 8000, findingCount: 40, criticalCount: 10, highCount: 30, coverage: { knownTotal: 8000, knownCount: 40, withheldCount: 0, unknownCount: 0, totalCount: 40 } },
  { repository: 'acme/auth',    totalCost: 2000, findingCount: 10, criticalCount: 0,  highCount: 2,  coverage: { knownTotal: 2000, knownCount: 10, withheldCount: 0, unknownCount: 0, totalCount: 10 } },
  { repository: 'acme/api',     totalCost: 4000, findingCount: 20, criticalCount: 2,  highCount: 8,  coverage: { knownTotal: 4000, knownCount: 20, withheldCount: 0, unknownCount: 0, totalCount: 20 } },
];

describe('layoutTreemap', () => {
  it('returns one rect per input, all inside the bounding box', () => {
    const rects = layoutTreemap(SAMPLE, { width: 800, height: 400 });
    expect(rects).toHaveLength(3);
    for (const r of rects) {
      expect(r.x0).toBeGreaterThanOrEqual(0);
      expect(r.y0).toBeGreaterThanOrEqual(0);
      expect(r.x1).toBeLessThanOrEqual(800);
      expect(r.y1).toBeLessThanOrEqual(400);
      expect(r.x1).toBeGreaterThan(r.x0);
      expect(r.y1).toBeGreaterThan(r.y0);
    }
  });

  it('rect area is proportional to totalCost (largest repo gets largest rect)', () => {
    const rects = layoutTreemap(SAMPLE, { width: 800, height: 400 });
    const byRepo = Object.fromEntries(rects.map(r => [r.repository, (r.x1 - r.x0) * (r.y1 - r.y0)]));
    expect(byRepo['acme/billing']).toBeGreaterThan(byRepo['acme/api']);
    expect(byRepo['acme/api']).toBeGreaterThan(byRepo['acme/auth']);
  });

  it('is deterministic across calls (same input -> identical rects)', () => {
    const a = layoutTreemap(SAMPLE, { width: 800, height: 400 });
    const b = layoutTreemap(SAMPLE, { width: 800, height: 400 });
    expect(a).toEqual(b);
  });

  it('returns empty array for empty input', () => {
    expect(layoutTreemap([], { width: 800, height: 400 })).toEqual([]);
  });
});

describe('severityDensityBucket', () => {
  it('returns 0 (clean) when there are zero findings', () => {
    expect(severityDensityBucket({ findingCount: 0, criticalCount: 0, highCount: 0 })).toBe(0);
  });

  it('returns 5 (deep crimson) when critical ratio is >=0.5', () => {
    expect(severityDensityBucket({ findingCount: 10, criticalCount: 5, highCount: 0 })).toBe(5);
  });

  it('returns a bucket between 1 and 5 for mixed severities', () => {
    const b = severityDensityBucket({ findingCount: 20, criticalCount: 1, highCount: 4 });
    expect(b).toBeGreaterThanOrEqual(1);
    expect(b).toBeLessThanOrEqual(5);
  });
});
