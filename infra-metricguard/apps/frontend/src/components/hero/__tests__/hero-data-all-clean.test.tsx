import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';

// Plan 4 Phase 3 Inc 13 Task 13.1 — Yossi's V-or-E escalation reply rerouted
// the empty-findings branch from <Hero variant="all-clean"> to the synthetic
// happy-variant X-Ray with a DEMO DATA ribbon. This test was previously
// pinning the old all-clean shape (Inc 6 Task 6.4 / GAP 15). The data-piping
// for resolved_savings + lastScanRelative is no longer reachable on the empty
// branch (13.2 SKIPPED per Yossi). We keep the file alive but pin the new
// fallback contract so the routing change is locked.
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

describe('<HeroData /> empty-findings branch (Plan 4 Phase 3 Inc 13 Task 13.1)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('routes the empty branch to the synthetic happy-variant X-Ray with a DEMO DATA ribbon', async () => {
    const ui = await HeroData({ now: new Date('2026-06-03T12:00:00Z') });
    render(ui as React.ReactElement);
    // Synthetic MG-GO-SSA-004 cortex finding renders, NOT the all-clean shield.
    expect(screen.getByText('MG-GO-SSA-004')).toBeInTheDocument();
    // Ribbon present so viewers can tell this is synthetic, not real data.
    expect(screen.getByTestId('hero-demo-data-ribbon')).toBeInTheDocument();
    // The old all-clean shield headline and $8,400 saved-this-quarter pin
    // must NOT render anymore (13.2 is SKIPPED per Yossi's V-or-E reply —
    // the empty branch belongs to 13.1's synthetic hero).
    expect(screen.queryByText(/Looks clean/i)).toBeNull();
  });

  it('still routes the no-scans branch to <Hero variant="no-scans"> when overview.total_scans === 0', async () => {
    const apiMod = await import('@/lib/api');
    (apiMod.fetchOverview as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      total_estimated_cost: 0,
      potential_savings: 0,
      resolved_savings: 0,
      open_findings_count: 0,
      resolved_findings_count: 0,
      suppressed_count: 0,
      total_scans: 0,
      team_count: 0,
      policy_pass_rate: 1,
      baseline_coverage: 0,
    });
    const ui = await HeroData({ now: new Date('2026-06-03T12:00:00Z') });
    render(ui as React.ReactElement);
    // The no-scans variant exposes its own data-hero-variant attr; no synthetic
    // ribbon and no MG-GO-SSA-004 badge there.
    expect(screen.queryByTestId('hero-demo-data-ribbon')).toBeNull();
    expect(screen.queryByText('MG-GO-SSA-004')).toBeNull();
  });
});
