import { render } from '@testing-library/react';
import { describe, it, expect, vi, beforeAll } from 'vitest';

beforeAll(() => {
  // jsdom has no ResizeObserver — recharts relies on it.
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return {
    ...actual,
    fetchOverview: vi.fn().mockResolvedValue({
      total_scans: 1284,
      open_findings_count: 47,
      resolved_findings_count: 219,
      team_count: 6,
      suppressed_count: 3,
      total_estimated_cost: 8400,
      potential_savings: 6000,
      resolved_savings: 1200,
      policy_pass_rate: 0.87,
    }),
    fetchTimeline: vi.fn().mockResolvedValue([]),
    fetchByRepository: vi.fn().mockResolvedValue([]),
    fetchFindingsList: vi.fn().mockResolvedValue([]),
    fetchOrgSettings: vi.fn().mockResolvedValue({ scale_profile: {} }),
    getOrgLicenseKey: vi.fn().mockResolvedValue('mg_test_123'),
  };
});
vi.mock('@/lib/api-server', () => ({
  getOrgLicenseKey: vi.fn().mockResolvedValue('mg_test_123'),
}));
vi.mock('@/lib/auth-helper', () => ({ safeAuth: vi.fn().mockResolvedValue(null) }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    refresh: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    prefetch: vi.fn(),
  }),
  usePathname: () => '/overview',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/app/(dashboard)/overview/_hero-data', () => ({
  HeroData: () => {
    throw new Promise<void>(() => {
      /* never resolves — keeps Suspense pending */
    });
  },
}));

import OverviewPage from '@/app/(dashboard)/overview/page';

describe('OverviewPage — Legacy Hero deleted (Plan 4 Phase 1 Task 6.1)', () => {
  it('does NOT render a legacy-hero region', async () => {
    const ui = await OverviewPage();
    const { container } = render(ui);
    expect(container.querySelector('[data-testid="legacy-hero"]')).toBeNull();
  });

  it('does NOT contain the "Legacy Hero" string anywhere in the DOM', async () => {
    const ui = await OverviewPage();
    const { container } = render(ui);
    expect(container.innerHTML).not.toMatch(/legacy hero/i);
  });

  it('does NOT render the duplicate stats strip (10 KPI cards) — only KpiStrip remains', async () => {
    const ui = await OverviewPage();
    const { container } = render(ui);
    // KpiStrip exposes data-kpi-card on each card. After deletion, ≤5 cards.
    const cards = container.querySelectorAll('[data-kpi-card]');
    expect(cards.length).toBeLessThanOrEqual(5);
  });

  it('renders RiskStrip (data-testid="risk-strip") exactly once', async () => {
    const ui = await OverviewPage();
    const { container } = render(ui);
    // eslint-disable-next-line no-console
    console.log('OVERVIEW_HTML_HEAD:', container.innerHTML.slice(0, 800));
    expect(container.querySelectorAll('[data-testid="risk-strip"]')).toHaveLength(1);
  });

  it('renders KpiStrip (data-testid="kpi-strip") exactly once', async () => {
    const ui = await OverviewPage();
    const { container } = render(ui);
    expect(container.querySelectorAll('[data-testid="kpi-strip"]')).toHaveLength(1);
  });
});
