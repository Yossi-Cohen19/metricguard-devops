import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';

// Mock the data-layer used by HeroData (Plan 4 Phase 3 Inc 6 Task 6.4 GAP 15).
// HeroData reads:
//   - getOrgLicenseKey() from @/lib/api-server
//   - fetchFindingsList() + fetchOverview() + fetchTimeline() from @/lib/api
//   - readDemoModeCookie() from @/lib/demo-mode/actions
vi.mock('@/lib/api-server', () => ({
  getOrgLicenseKey: vi.fn(async () => 'mg_ent_x'),
}));
vi.mock('@/lib/api', () => ({
  fetchFindingsList: vi.fn(async () => [] as unknown[]),
  fetchOverview: vi.fn(async () => ({
    total_estimated_cost: 0,
    potential_savings: 0,
    resolved_savings: 8400,
    open_findings_count: 0,
    resolved_findings_count: 7,
    suppressed_count: 0,
    total_scans: 3,
    team_count: 1,
    policy_pass_rate: 1,
    baseline_coverage: 0,
  })),
  fetchTimeline: vi.fn(async () => [
    {
      date: '2026-06-03T10:00:00Z',
      total_cost: 0,
      open_findings: 0,
      resolved_findings: 7,
      suppressed_count: 0,
    },
  ]),
}));
vi.mock('@/lib/demo-mode/actions', () => ({
  readDemoModeCookie: vi.fn(async () => false),
  setDemoMode: vi.fn(async () => ({ enabled: true })),
}));

import { HeroData } from '@/app/(dashboard)/overview/_hero-data';

describe('<HeroData /> all-clean variant data piping (Task 6.4 — GAP 15)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('passes resolved_savings as savedThisQuarter and last timeline date as lastScanRelative', async () => {
    // HeroData is an async Server Component — render its resolved JSX.
    const ui = await HeroData({ now: new Date('2026-06-03T12:00:00Z') });
    render(ui as React.ReactElement);
    expect(screen.getByText(/\$8,400/)).toBeInTheDocument();
    // 2h delta against the fixed `now` -> ends in "h ago" (allow whitespace
    // variants but keep the "h ago" suffix specific so '0m ago' / 'never' fail).
    expect(screen.getByText(/last scan:\s*2h ago/i)).toBeInTheDocument();
  });

  it('renders "never" when timeline has no entries', async () => {
    const apiMod = await import('@/lib/api');
    (apiMod.fetchTimeline as ReturnType<typeof vi.fn>).mockResolvedValueOnce([]);
    const ui = await HeroData({ now: new Date('2026-06-03T12:00:00Z') });
    render(ui as React.ReactElement);
    expect(screen.getByText(/last scan:\s*never/i)).toBeInTheDocument();
  });
});
