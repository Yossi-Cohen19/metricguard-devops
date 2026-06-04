import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Plan 4 Phase 3 Inc 6 Task 6.2 (GAP 11) — no-scans state must route through
// the full page shell + HeroEmptyNoScans, not the legacy <EmptyState
// variant='no-scans'/> early return.
//
// Two complementary assertions:
//   1) overview/page.tsx no longer early-returns for total_scans === 0
//      (source-string assertion — proves the early-return path is gone even
//      under PPR + Suspense + Clerk auth which would be hard to mock in jsdom).
//   2) <HeroData /> with empty findings + zero total_scans renders the
//      <HeroEmptyNoScans /> inside an <article data-hero-variant="no-scans">
//      with the install command 'metricguard scan .'.

vi.mock('@/lib/api-server', () => ({
  getOrgLicenseKey: vi.fn(async () => 'mg_ent_x'),
}));
vi.mock('@/lib/api', () => ({
  fetchFindingsList: vi.fn(async () => [] as unknown[]),
  fetchOverview: vi.fn(async () => ({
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
  })),
  fetchTimeline: vi.fn(async () => []),
}));
vi.mock('@/lib/demo-mode/actions', () => ({
  readDemoModeCookie: vi.fn(async () => false),
  setDemoMode: vi.fn(async () => ({ enabled: false })),
}));

import { HeroData } from '@/app/(dashboard)/overview/_hero-data';

describe('overview page no-scans shell preservation (Task 6.2 — GAP 11)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('page.tsx no longer early-returns <EmptyState variant="no-scans" />', () => {
    const pageSrc = readFileSync(
      resolve(__dirname, '..', 'page.tsx'),
      'utf-8',
    );
    // The deleted early-return pattern. The page may still import EmptyState
    // for the no-license branch — that's allowed. We only forbid the
    // total_scans === 0 / no-scans early return.
    expect(pageSrc).not.toMatch(/total_scans\s*===\s*0[^]*?EmptyState[^]*?variant="no-scans"/);
    // Belt-and-braces: forbid the literal previewHref=/preview no-scans card
    // outside of the hero region.
    expect(pageSrc).not.toMatch(/variant="no-scans"\s+previewHref="\/preview"/);
  });

  it('<HeroData/> renders <HeroEmptyNoScans/> with the install command when no scans exist', async () => {
    const ui = await HeroData({ now: new Date('2026-06-03T12:00:00Z') });
    render(ui as React.ReactElement);
    // Hero shell wrapper with the no-scans variant marker.
    const region = document.querySelector('[data-hero-variant="no-scans"]');
    expect(region).not.toBeNull();
    // Install command must be inside the hero region.
    expect(region!.textContent).toMatch(/metricguard scan \./);
  });
});
