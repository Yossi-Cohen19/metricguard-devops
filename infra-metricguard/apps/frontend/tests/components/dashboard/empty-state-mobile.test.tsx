// Plan 4 Phase 2 Task 8.2 / Phase 3 Task 7.4 —
// generic <EmptyState /> mobile CLI overflow fix.
//
// Two mobile-overflow regressions for the "no-scans" variant:
//   1. The CLI <pre> previously used the default `whitespace-pre` behavior
//      from `<pre>` and could overflow horizontally on narrow viewports. The
//      current two-line continuation wraps in-place so the license flag is
//      visible without horizontal scrolling.
//   2. The CTA wrapper previously rendered as `flex flex-wrap`. On narrow
//      viewports the three CTAs wrapped awkwardly. We assert it now uses
//      `flex-col sm:flex-row sm:items-center sm:justify-center gap-3`
//      so the buttons stack on mobile and flow horizontally on >=sm.

import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { EmptyState } from '@/components/dashboard/empty-state';

describe('<EmptyState /> mobile CLI overflow (Plan 4 Phase 2 Task 8.2)', () => {
  it('CLI <pre> wraps the two-line command without horizontal overflow', () => {
    const { container } = render(<EmptyState variant="no-scans" />);
    const pre = container.querySelector('pre');
    expect(pre).not.toBeNull();
    const cls = pre!.className;
    expect(cls).toMatch(/whitespace-pre-wrap/);
    expect(cls).toMatch(/break-words/);
    expect(cls).not.toMatch(/overflow-x-auto/);
  });

  it('CTA wrapper stacks on mobile (flex-col) and flows horizontally on sm+', () => {
    render(<EmptyState variant="no-scans" />);
    // The "Get license key" link is inside the CTA wrapper; walk up to find it.
    const link = screen.getByRole('link', { name: /get license key/i });
    let wrapper: HTMLElement | null = link.parentElement;
    // Some buttons render asChild; the wrapper is the nearest div with flex.
    while (wrapper && !wrapper.className.includes('flex')) {
      wrapper = wrapper.parentElement;
    }
    expect(wrapper).not.toBeNull();
    const cls = wrapper!.className;
    expect(cls).toMatch(/flex-col/);
    expect(cls).toMatch(/sm:flex-row/);
    expect(cls).toMatch(/sm:items-center/);
    expect(cls).toMatch(/sm:justify-center/);
    expect(cls).toMatch(/gap-3/);
  });
});
