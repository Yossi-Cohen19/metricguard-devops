// Plan 4 Phase 2 Task 8.7 — PodiumSparkline (inline-SVG 96×24 trend strip).
//
// Renders a 4-week per-team cost trend as a single <svg> line — NO recharts
// (preserves the <130 KB route budget per Spec 1 perf gate). Used inside
// PodiumCard for ranks 1/2/3, accent-colored amber / silver / bronze to
// match the medal colors above.
//
// Pins:
//   1. Renders an inline <svg> with viewBox '0 0 96 24'.
//   2. Renders exactly one <path> with a non-empty `d` attribute.
//   3. Accent class flows through to the <svg currentColor> via className.
//   4. Empty / single-point series fail gracefully (renders the svg without a
//      crash) — the page contract is the strip is always present even if
//      the trend API stub returns nothing.
//   5. NEVER imports recharts (structural assertion via file read).

import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { PodiumSparkline } from '@/components/dashboard/teams/podium-sparkline.client';

describe('<PodiumSparkline />', () => {
  it('renders an inline <svg> with the 96×24 viewBox', () => {
    const { container } = render(
      <PodiumSparkline
        points={[
          { week_start: '2026-05-04', cost: 100, finding_count: 1, cost_withheld_count: 0, cost_unknown_count: 0 },
          { week_start: '2026-05-11', cost: 200, finding_count: 1, cost_withheld_count: 0, cost_unknown_count: 0 },
          { week_start: '2026-05-18', cost: 300, finding_count: 1, cost_withheld_count: 0, cost_unknown_count: 0 },
          { week_start: '2026-05-25', cost: 400, finding_count: 1, cost_withheld_count: 0, cost_unknown_count: 0 },
        ]}
      />,
    );
    const svg = container.querySelector('svg');
    expect(svg).not.toBeNull();
    expect(svg!.getAttribute('viewBox')).toBe('0 0 96 24');
  });

  it('renders exactly one <path> with a non-empty d attribute', () => {
    const { container } = render(
      <PodiumSparkline
        points={[
          { week_start: '2026-05-04', cost: 100, finding_count: 1, cost_withheld_count: 0, cost_unknown_count: 0 },
          { week_start: '2026-05-11', cost: 200, finding_count: 1, cost_withheld_count: 0, cost_unknown_count: 0 },
          { week_start: '2026-05-18', cost: 300, finding_count: 1, cost_withheld_count: 0, cost_unknown_count: 0 },
          { week_start: '2026-05-25', cost: 400, finding_count: 1, cost_withheld_count: 0, cost_unknown_count: 0 },
        ]}
      />,
    );
    const paths = container.querySelectorAll('svg path');
    expect(paths).toHaveLength(1);
    const d = paths[0].getAttribute('d');
    expect(d).toBeTruthy();
    expect(d!.length).toBeGreaterThan(0);
    // Path should be a line (M x y L x y …) so starts with M.
    expect(d!.startsWith('M')).toBe(true);
  });

  it('passes the accent className down to the <svg> so currentColor flows', () => {
    const { container } = render(
      <PodiumSparkline
        className="text-amber-400"
        points={[
          { week_start: '2026-05-04', cost: 100, finding_count: 1, cost_withheld_count: 0, cost_unknown_count: 0 },
          { week_start: '2026-05-25', cost: 400, finding_count: 1, cost_withheld_count: 0, cost_unknown_count: 0 },
        ]}
      />,
    );
    const svg = container.querySelector('svg');
    expect(svg).not.toBeNull();
    expect(svg!.getAttribute('class')).toMatch(/text-amber-400/);
  });

  it('handles an empty points array without crashing (renders the svg shell)', () => {
    const { container } = render(<PodiumSparkline points={[]} />);
    const svg = container.querySelector('svg');
    expect(svg).not.toBeNull();
    // No path when there's nothing to draw.
    const paths = container.querySelectorAll('svg path');
    expect(paths.length).toBe(0);
  });

  it('handles a flat series (all zeros) by drawing a flat baseline path', () => {
    const { container } = render(
      <PodiumSparkline
        points={[
          { week_start: '2026-05-04', cost: 0, finding_count: 0, cost_withheld_count: 0, cost_unknown_count: 0 },
          { week_start: '2026-05-11', cost: 0, finding_count: 0, cost_withheld_count: 0, cost_unknown_count: 0 },
          { week_start: '2026-05-18', cost: 0, finding_count: 0, cost_withheld_count: 0, cost_unknown_count: 0 },
          { week_start: '2026-05-25', cost: 0, finding_count: 0, cost_withheld_count: 0, cost_unknown_count: 0 },
        ]}
      />,
    );
    const paths = container.querySelectorAll('svg path');
    expect(paths).toHaveLength(1);
    const d = paths[0].getAttribute('d');
    expect(d).toBeTruthy();
  });

  it('breaks the path at an all-unavailable point instead of plotting stale cost as zero', () => {
    const { container } = render(
      <PodiumSparkline
        points={[
          { week_start: '2026-05-04', cost: 100, finding_count: 1, cost_withheld_count: 0, cost_unknown_count: 0 },
          { week_start: '2026-05-11', cost: 900, finding_count: 1, cost_withheld_count: 1, cost_unknown_count: 0 },
          { week_start: '2026-05-18', cost: 300, finding_count: 1, cost_withheld_count: 0, cost_unknown_count: 0 },
        ]}
      />,
    );
    const svg = container.querySelector('svg');
    expect(svg).toHaveAttribute('data-cost-state', 'partial');
    expect(svg).toHaveAccessibleName(/known subtotal trend with incomplete monetary coverage/i);
    expect(container.querySelectorAll('svg path')).toHaveLength(2);
  });

  it('draws no path when every populated point is unavailable', () => {
    const { container } = render(
      <PodiumSparkline
        points={[
          { week_start: '2026-05-04', cost: 700, finding_count: 1, cost_withheld_count: 1, cost_unknown_count: 0 },
          { week_start: '2026-05-11', cost: 800, finding_count: 1, cost_withheld_count: 0, cost_unknown_count: 1 },
        ]}
      />,
    );
    const svg = container.querySelector('svg');
    expect(svg).toHaveAttribute('data-cost-state', 'unavailable');
    expect(svg).toHaveAccessibleName(/monetary trend unavailable/i);
    expect(container.querySelectorAll('svg path')).toHaveLength(0);
  });

  it('NEVER imports recharts (Spec 1 perf gate: <130 KB route budget)', () => {
    // structural assertion via direct file read — fails fast if a follow-up
    // sneaks recharts into the sparkline (which would bloat the /teams
    // route past its perf budget and undo the inline-SVG win).
    const fs = require('node:fs') as typeof import('node:fs');
    const path = require('node:path') as typeof import('node:path');
    const src = fs.readFileSync(
      path.resolve(__dirname, '../../../src/components/dashboard/teams/podium-sparkline.client.tsx'),
      'utf8',
    );
    expect(src).not.toMatch(/from\s+['"]recharts['"]/);
    expect(src).not.toMatch(/require\(['"]recharts['"]\)/);
  });
});
