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
      };
    });
    const Page = (await import('@/app/(dashboard)/findings/page')).default;
    const ui = await Page();
    const { container } = render(ui as React.ReactElement);
    // Task 7.1 header meta line
    expect(container.textContent).toMatch(/2 open/);
    expect(container.textContent).toMatch(/\$2,400\/mo at risk/);
    // Pre-existing TopOfBacklogRail (mounted on populated branch)
    expect(container.querySelectorAll('[data-testid="top-of-backlog-card"]').length).toBeGreaterThan(0);
  });
});
