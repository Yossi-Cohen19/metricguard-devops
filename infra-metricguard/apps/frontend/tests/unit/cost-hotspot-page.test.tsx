import { describe, it, expect } from 'vitest';
import { buildHotspotRects } from '@/app/(dashboard)/cost-hotspot/build-hotspot-rects';
import type { RepositoryCost } from '@/lib/api';

const REPOS: RepositoryCost[] = [
  { repository: 'acme/billing', total_cost: 8000, finding_count: 40, critical_count: 10, high_count: 30 },
  { repository: 'acme/api',     total_cost: 4000, finding_count: 20, critical_count: 2,  high_count: 8 },
  { repository: 'acme/auth',    total_cost: 2000, finding_count: 0,  critical_count: 0,  high_count: 0 },
];

describe('buildHotspotRects', () => {
  it('maps RepositoryCost[] -> TreemapRect[] with one rect per repo', () => {
    const rects = buildHotspotRects(REPOS, { width: 800, height: 400 });
    expect(rects).toHaveLength(3);
    expect(rects.map((r) => r.repository).sort()).toEqual(['acme/api', 'acme/auth', 'acme/billing']);
  });

  it('sets densityBucket=0 for repos with zero findings', () => {
    const rects = buildHotspotRects(REPOS, { width: 800, height: 400 });
    expect(rects.find((r) => r.repository === 'acme/auth')!.densityBucket).toBe(0);
  });

  it('returns [] when input is empty', () => {
    expect(buildHotspotRects([], { width: 800, height: 400 })).toEqual([]);
  });
});
