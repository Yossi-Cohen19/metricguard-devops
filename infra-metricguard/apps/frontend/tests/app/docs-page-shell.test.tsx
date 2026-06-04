import { describe, it, expect, beforeAll } from 'vitest';
import { render, screen } from '@testing-library/react';
import DocsPage from '@/app/(public)/docs/page';

beforeAll(() => {
  if (typeof window.matchMedia !== 'function') {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: (query: string) => ({
        matches: false,
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
        onchange: null,
      }),
    });
  }
  if (typeof globalThis.IntersectionObserver === 'undefined') {
    (globalThis as Record<string, unknown>).IntersectionObserver = class {
      observe() {}
      disconnect() {}
      unobserve() {}
    };
  }
});

describe('/docs page after Inc 7 shell swap', () => {
  it('renders the new DocsHero H1 (not the old mesh-gradient slab)', () => {
    const { container } = render(<DocsPage />);
    expect(screen.getAllByText(/^Documentation$/)).not.toHaveLength(0);
    expect(container.querySelector('.mesh-gradient')).toBeNull();
  });

  it('preserves all 15 existing section anchors', () => {
    const { container } = render(<DocsPage />);
    const REQUIRED = ['quickstart','how-it-works','platforms','live-api','install','cli-reference','scan-flags','output-formats','ci-cd','suppression','precision','config','env-vars','performance','troubleshooting'];
    for (const id of REQUIRED) {
      expect(container.querySelector(`#${id}`)).toBeTruthy();
    }
  });

  it('mounts the NavSidebar (left), article, and TocSidebar (right)', () => {
    render(<DocsPage />);
    expect(screen.getByLabelText(/documentation sections/i)).toBeInTheDocument();
    expect(screen.getByRole('article')).toBeInTheDocument();
    expect(screen.getByText(/on this page/i)).toBeInTheDocument();
  });

  // Plan 4 Phase 3 / Carry-over C-4 — extend ruleId chip usage on docs.
  // Before C-4 only the `metricguard rules explain MG-PY-001` snippet near
  // the CLI reference used the red-dot ruleId treatment. The inline-suppression
  // example is the most representative rule-specific snippet on the page;
  // wiring it to ruleId="MG-PY-001" gives the docs page at least two
  // ruleId chips, matching the chip-pattern parity called out in Phase 2.
  it('renders the ruleId red-dot chip on at least two CopyCodeBlock instances (C-4)', () => {
    render(<DocsPage />);
    const chips = screen.getAllByTestId('docs-codeblock-rule-id');
    expect(chips.length).toBeGreaterThanOrEqual(2);
    // Both current chips reference MG-PY-001 (rules-explain CLI demo + inline-suppression snippet).
    chips.forEach((c) => expect(c.textContent).toMatch(/MG-PY-001/));
  });
});
