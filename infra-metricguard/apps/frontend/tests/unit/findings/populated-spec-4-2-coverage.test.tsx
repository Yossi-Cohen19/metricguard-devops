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

// /preview/findings is a public preview that doesn't actually call safeAuth,
// but the mock is harmless and matches the Plan 4 Phase 2 Task 7.6 brief.
vi.mock('@/lib/auth-helper', () => ({ safeAuth: vi.fn().mockResolvedValue(undefined) }));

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
  usePathname: () => '/preview/findings',
  useSearchParams: () => new URLSearchParams(),
}));

describe('/preview/findings is the populated-state audit harness for Spec 2 §4.2', () => {
  it('renders all six §4.2 surfaces (a-f) when demo fixture is loaded', async () => {
    const Page = (await import('@/app/preview/findings/page')).default;
    const ui = await Page();
    const { container } = render(ui as React.ReactElement);
    // a — Top-of-Backlog rail (3 cards)
    expect(container.querySelectorAll('[data-testid="top-of-backlog-card"]').length).toBe(3);
    // b — SSA chip
    expect(container.querySelector('[data-testid="finding-row-ssa-chip"]')).toBeTruthy();
    // c — cmdk filter palette trigger (⌘K hint)
    expect(container.textContent).toMatch(/⌘K|Cmd\+K|Ctrl\+K/i);
    // d — sticky bulk action bar slot present (hidden until row selected)
    expect(container.querySelector('[data-testid="findings-bulk-action-bar"]')).toBeTruthy();
    // e — peek-drawer trigger slot (lazy-loaded; presence of testid root is enough)
    expect(container.querySelector('[data-testid="finding-row-peek-trigger"]')).toBeTruthy();
    // f — sprint capacity panel
    expect(container.querySelector('[data-testid="sprint-capacity-panel"]')).toBeTruthy();
  });

  it('Top-of-Backlog rail is sorted by fix-ROI desc (highest $/min first)', async () => {
    const Page = (await import('@/app/preview/findings/page')).default;
    const ui = await Page();
    const { container } = render(ui as React.ReactElement);
    const cards = container.querySelectorAll('[data-testid="top-of-backlog-card"]');
    const rois = Array.from(cards).map((c) => {
      // textContent concatenates adjacent DOM nodes without separators, so
      // `<code>MG-GO-001</code><span>95 $/min</span>` becomes
      // "MG-GO-00195 $/min" — the rule_id's trailing digits collide with the
      // ROI value, breaking a plain `(\d+)\s*\$/min` capture (it greedily
      // matches "00195"). Find the "$/min" sibling node directly instead.
      const roiNode = Array.from(c.querySelectorAll('*')).find((el) =>
        /^\s*\d+\s*\$\/min\s*$/.test(el.textContent || ''),
      );
      const m = roiNode?.textContent?.match(/(\d+)\s*\$\/min/);
      return m ? parseInt(m[1], 10) : 0;
    });
    for (let i = 0; i < rois.length - 1; i++) expect(rois[i]).toBeGreaterThanOrEqual(rois[i + 1]);
  });
});
