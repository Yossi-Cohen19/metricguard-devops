import { describe, it, expect, vi, beforeAll } from 'vitest';
import { render } from '@testing-library/react';
import React from 'react';

// jsdom has no matchMedia — EnhancedFindingsTable uses it to detect touch +
// prefers-reduced-motion (for the peek-drawer hover gate).
beforeAll(() => {
  if (!window.matchMedia) {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: (query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      }),
    });
  }
});

// Page calls safeAuth() and dynamic-imports getOrgLicenseKey. Stub both so
// the populated branch executes without contacting Clerk or the SaaS API.
vi.mock('@/lib/auth-helper', () => ({
  safeAuth: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('@/lib/api-server', () => ({
  getOrgLicenseKey: vi.fn().mockResolvedValue('mg_test'),
}));

// EnhancedFindingsTable + FindingsFilterPalette read next/navigation hooks.
vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    refresh: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    prefetch: vi.fn(),
  }),
  usePathname: () => '/findings',
  useSearchParams: () => new URLSearchParams(),
}));

describe('Findings page populated branch — Phase 2 integration pin', () => {
  it('renders header meta line + Top-of-Backlog rail together (Task 7.1 deliverable)', async () => {
    vi.doMock('@/lib/api', async () => {
      const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
      return {
        ...actual,
        fetchFindingsList: vi.fn().mockResolvedValue([
          {
            id: 'a',
            rule_id: 'MG-GO-001',
            severity: 'high',
            message: 'm',
            repository: 'cortex',
            file_path: 'a.go',
            confidence: 0.9,
            estimated_monthly_cost: 400,
            estimated_fix_minutes: 5,
            status: 'open',
            owner: '',
            fingerprint: 'fp1',
            category: '',
            created_at: '2026-05-01',
          },
          {
            id: 'b',
            rule_id: 'MG-PY-001',
            severity: 'high',
            message: 'm',
            repository: 'mimir',
            file_path: 'b.py',
            confidence: 0.9,
            estimated_monthly_cost: 2000,
            estimated_fix_minutes: 1440,
            status: 'open',
            owner: '',
            fingerprint: 'fp2',
            category: '',
            created_at: '2026-05-01',
          },
        ]),
        fetchRecentReports: vi.fn().mockResolvedValue([]),
      };
    });
    const Page = (await import('@/app/(dashboard)/findings/page')).default;
    const ui = await Page({ searchParams: Promise.resolve({}) });
    const { container } = render(ui as React.ReactElement);
    // Task 7.1 header meta line
    expect(container.textContent).toMatch(/2 open/);
    expect(container.textContent).toMatch(/\$2,400\/mo at risk/);
    // Pre-existing TopOfBacklogRail (mounted on populated branch)
    expect(container.querySelectorAll('[data-testid="top-of-backlog-card"]').length).toBeGreaterThan(0);
    expect(container.textContent).toContain('Active Issues');
    expect(container.textContent).not.toContain('All Findings');
  });
});

// Plan 4 Phase 3 C-6 / Task 7.2 + 7.3 + 7.4 + Inc 13 Task 13.10 —
// empty-branch integration pin.
//
// Pins all four empty-state polish changes together so a future refactor
// of /findings can't silently regress any single one:
//   - 7.3: 3-card ghost-rail mounted above the first-scan activation panel
//   - 7.4: mobile-safe CLI snippet with `\` continuation
//   - Inc 13 Task 13.10: recent-scans widget CTA routes to onboarding
describe('Findings page empty branch — Phase 3 integration pin (Tasks 7.2 + 7.3 + 7.4)', () => {
  it('mounts ghost-rail + first-scan panel + two-line snippet + Settings onboarding CTA', async () => {
    vi.resetModules();
    vi.doMock('@/lib/api', async () => {
      const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
      return {
        ...actual,
        fetchFindingsList: vi.fn().mockResolvedValue([]),
        fetchRecentReports: vi.fn().mockResolvedValue([]),
      };
    });
    const Page = (await import('@/app/(dashboard)/findings/page')).default;
    const ui = await Page({ searchParams: Promise.resolve({}) });
    const { container, getByRole } = render(ui as React.ReactElement);

    // 7.3 — ghost rail mounted above activation panel
    expect(container.querySelector('[data-testid="findings-empty-ghost-rail"]')).toBeTruthy();
    expect(container.querySelectorAll('[data-testid="ghost-backlog-card"]').length).toBe(3);

    expect(container.textContent).toMatch(/Run one scan to populate the remediation queue/i);
    expect(container.textContent).not.toMatch(/No scans uploaded yet/i);

    // 7.4 — two-line CLI snippet + mobile-safe wrap classes
    const pre = container.querySelector('pre');
    expect(pre).toBeTruthy();
    expect(pre!.textContent).toContain('--upload \\');
    expect(pre!.textContent).toContain('--license-key $MG_LICENSE_KEY');

    const licenseCta = getByRole('link', { name: /get license key/i });
    expect(licenseCta).toHaveAttribute('href', '/settings#license-key');

    const recentScanCta = getByRole('link', { name: /set up your first upload/i });
    expect(recentScanCta).toHaveAttribute('href', '/settings#license-key');
  });
});
