import { beforeEach, describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { buildHotspotRects } from '@/app/(dashboard)/cost-hotspot/build-hotspot-rects';
import type { RepositoryCost } from '@/lib/api';

const { fetchByRepositoryMock } = vi.hoisted(() => ({ fetchByRepositoryMock: vi.fn() }));

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return { ...actual, fetchByRepository: fetchByRepositoryMock };
});
vi.mock('@/lib/api-server', () => ({ getOrgLicenseKey: vi.fn(async () => 'test-license') }));
vi.mock('@/lib/auth-helper', () => ({ safeAuth: vi.fn(async () => ({ userId: 'user-1' })) }));
vi.mock('@/components/charts/cost-hotspot-stats.client', () => ({
  CostHotspotStats: () => <div data-testid="hotspot-stats" />,
}));
vi.mock('@/components/charts/cost-hotspot-treemap.client', () => ({
  CostHotspotTreemap: () => <div data-testid="hotspot-treemap" />,
}));

import CostHotspotPage from '@/app/(dashboard)/cost-hotspot/page';

const REPOS: RepositoryCost[] = [
  { repository: 'acme/billing', total_cost: 8000, cost_withheld_count: 0, cost_unknown_count: 0, finding_count: 40, critical_count: 10, high_count: 30 },
  { repository: 'acme/api',     total_cost: 4000, cost_withheld_count: 0, cost_unknown_count: 0, finding_count: 20, critical_count: 2,  high_count: 8 },
  { repository: 'acme/auth',    total_cost: 0,    cost_withheld_count: 0, cost_unknown_count: 0, finding_count: 2,  critical_count: 0,  high_count: 0 },
];

describe('buildHotspotRects', () => {
  beforeEach(() => fetchByRepositoryMock.mockReset());

  it('maps RepositoryCost[] -> TreemapRect[] with one rect per repo', () => {
    const rects = buildHotspotRects(REPOS, { width: 800, height: 400 });
    expect(rects).toHaveLength(3);
    expect(rects.map((r) => r.repository).sort()).toEqual(['acme/api', 'acme/auth', 'acme/billing']);
  });

  it('carries complete coverage and keeps a stated zero at zero weight', () => {
    const rects = buildHotspotRects(REPOS, { width: 800, height: 400 });
    const auth = rects.find((r) => r.repository === 'acme/auth')!;
    expect(auth.totalCost).toBe(0);
    expect(auth.coverage).toMatchObject({ knownCount: 2, withheldCount: 0, unknownCount: 0 });
  });

  it('uses only the known subtotal for mixed coverage', () => {
    const [rect] = buildHotspotRects([{
      repository: 'acme/mixed',
      total_cost: 125,
      cost_withheld_count: 1,
      cost_unknown_count: 1,
      finding_count: 4,
      critical_count: 1,
      high_count: 1,
    }], { width: 800, height: 400 });
    expect(rect.totalCost).toBe(125);
    expect(rect.coverage).toMatchObject({ knownCount: 2, withheldCount: 1, unknownCount: 1 });
  });

  it('never gives stale all-withheld or missing-marker rows positive area', () => {
    const rects = buildHotspotRects([
      { repository: 'acme/withheld', total_cost: 9999, cost_withheld_count: 2, cost_unknown_count: 0, finding_count: 2, critical_count: 1, high_count: 0 },
      { repository: 'acme/legacy', total_cost: 7777, finding_count: 3, critical_count: 0, high_count: 1 },
    ], { width: 800, height: 400 });
    expect(rects.map((rect) => [rect.repository, rect.totalCost])).toEqual([
      ['acme/legacy', 0],
      ['acme/withheld', 0],
    ]);
    expect(rects.find((rect) => rect.repository === 'acme/withheld')?.coverage.knownCount).toBe(0);
    expect(rects.find((rect) => rect.repository === 'acme/legacy')?.coverage.unknownCount).toBe(3);
  });

  it('returns [] when input is empty', () => {
    expect(buildHotspotRects([], { width: 800, height: 400 })).toEqual([]);
  });

  it('keeps the complete-positive page free of partial-coverage annotation', async () => {
    fetchByRepositoryMock.mockResolvedValue(REPOS);
    render(await CostHotspotPage());
    expect(screen.queryByTestId('cost-hotspot-coverage-disclosure')).not.toBeInTheDocument();
    expect(screen.getByText(/area = stated monthly cost/i)).toBeInTheDocument();
  });

  it('renders a visible mixed-coverage page annotation with the known subtotal', async () => {
    fetchByRepositoryMock.mockResolvedValue([{
      repository: 'acme/mixed', total_cost: 500, cost_withheld_count: 1, cost_unknown_count: 1,
      finding_count: 4, critical_count: 1, high_count: 1,
    }]);
    render(await CostHotspotPage());
    const disclosure = screen.getByTestId('cost-hotspot-coverage-disclosure');
    expect(disclosure).toHaveTextContent('$500 known');
    expect(disclosure).toHaveTextContent('estimate withheld for 1 finding');
    expect(disclosure).toHaveTextContent('estimate unavailable for 1 finding');
  });

  it.each([
    ['all withheld', { cost_withheld_count: 2, cost_unknown_count: 0 }],
    ['all unknown', { cost_withheld_count: 0, cost_unknown_count: 2 }],
    ['missing markers', {}],
  ])('renders %s coverage as unavailable without the stale positive', async (_label, markers) => {
    fetchByRepositoryMock.mockResolvedValue([{
      repository: 'acme/unavailable', total_cost: 9999, finding_count: 2,
      critical_count: 1, high_count: 0, ...markers,
    }]);
    render(await CostHotspotPage());
    const disclosure = screen.getByTestId('cost-hotspot-coverage-disclosure');
    expect(disclosure).toHaveTextContent(/estimate withheld|estimate unavailable/i);
    expect(disclosure).not.toHaveTextContent('$9,999');
  });
});
