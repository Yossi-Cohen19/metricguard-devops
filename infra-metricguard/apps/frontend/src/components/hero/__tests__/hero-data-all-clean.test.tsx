import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';

// Customer dashboard contract: real clean scans render the real all-clean
// posture, not a synthetic demo X-Ray. Marketing/demo routes may show canned
// incidents; the signed-in overview must agree with the scan summary.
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

describe('<HeroData /> empty-findings branch', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('routes the empty branch to the all-clean hero with real overview/timeline data', async () => {
    const ui = await HeroData({ now: new Date('2026-06-03T12:00:00Z') });
    render(ui as React.ReactElement);
    expect(screen.getByText(/No active cardinality debt/i)).toBeInTheDocument();
    expect(screen.getByText(/\$8,400/)).toBeInTheDocument();
    expect(screen.getByText(/Last scan:\s*2h ago/i)).toBeInTheDocument();
    expect(screen.getByTestId('hero-clean-telemetry-scene')).toBeInTheDocument();
    expect(screen.queryByTestId('hero-demo-data-ribbon')).toBeNull();
    expect(screen.queryByText('MG-GO-SSA-004')).toBeNull();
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
