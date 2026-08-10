import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { TreemapRect } from '@/lib/treemap/layout';

const pushMock = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: pushMock }),
}));

vi.mock('recharts', async () => {
  const actual = await vi.importActual<typeof import('recharts')>('recharts');
  return {
    ...actual,
    Treemap: ({ data, content, isAnimationActive }: { data: TreemapRect[]; content: (p: TreemapRect & { x: number; y: number; width: number; height: number }) => React.ReactNode; isAnimationActive: string | boolean }) => (
      <svg data-testid="treemap-svg" data-animation={String(isAnimationActive)} data-repositories={data.map((item) => item.repository).join(',')} width={800} height={400}>
        {/* Recharts also calls `content` for the synthetic root/container node,
            which has NO repository/totalCost. Render it here so the renderNode
            root-guard is exercised (regression: fmtUsd(undefined) used to crash
            the whole treemap — only surfaced in a real browser). */}
        {content({ x: 0, y: 0, width: 800, height: 400 } as TreemapRect & { x: number; y: number; width: number; height: number })}
        {data.map((d) => content({ ...d, x: d.x0, y: d.y0, width: d.x1 - d.x0, height: d.y1 - d.y0 }))}
      </svg>
    ),
    ResponsiveContainer: ({ children }: { children: React.ReactNode }) => <div data-testid="rc">{children}</div>,
  };
});

import { CostHotspotTreemap } from '@/components/charts/cost-hotspot-treemap.client';

const RECTS: TreemapRect[] = [
  { repository: 'acme/billing', totalCost: 8000, findingCount: 40, criticalCount: 10, highCount: 30, coverage: { knownTotal: 8000, knownCount: 40, withheldCount: 0, unknownCount: 0, totalCount: 40 }, densityBucket: 5, x0: 0,   y0: 0, x1: 400, y1: 300 },
  { repository: 'acme/api',     totalCost: 4000, findingCount: 20, criticalCount: 2,  highCount: 8,  coverage: { knownTotal: 4000, knownCount: 20, withheldCount: 0, unknownCount: 0, totalCount: 20 }, densityBucket: 3, x0: 400, y0: 0, x1: 600, y1: 300 },
  { repository: 'acme/auth',    totalCost: 2000, findingCount: 5,  criticalCount: 0,  highCount: 2,  coverage: { knownTotal: 2000, knownCount: 5, withheldCount: 0, unknownCount: 0, totalCount: 5 }, densityBucket: 2, x0: 600, y0: 0, x1: 800, y1: 300 },
];

beforeEach(() => pushMock.mockReset());

describe('CostHotspotTreemap', () => {
  it('renders one focusable rect per repo plus an sr-only mirror table', () => {
    render(<CostHotspotTreemap rects={RECTS} />);
    expect(screen.getAllByRole('button')).toHaveLength(RECTS.length);
    expect(screen.getByRole('table')).toBeInTheDocument();
  });

  it('starts with the first rect focusable (tabIndex 0) and the rest at -1', () => {
    render(<CostHotspotTreemap rects={RECTS} />);
    const buttons = screen.getAllByRole('button');
    expect(buttons[0].getAttribute('tabindex')).toBe('0');
    expect(buttons[1].getAttribute('tabindex')).toBe('-1');
    expect(buttons[2].getAttribute('tabindex')).toBe('-1');
  });

  it('ArrowRight moves focus to the next rect (roving tabindex)', () => {
    render(<CostHotspotTreemap rects={RECTS} />);
    const buttons = screen.getAllByRole('button');
    buttons[0].focus();
    fireEvent.keyDown(buttons[0], { key: 'ArrowRight' });
    expect(buttons[1].getAttribute('tabindex')).toBe('0');
    expect(buttons[0].getAttribute('tabindex')).toBe('-1');
  });

  it('Enter on a focused rect routes to /findings?repository=<repo>', () => {
    render(<CostHotspotTreemap rects={RECTS} />);
    const buttons = screen.getAllByRole('button');
    fireEvent.keyDown(buttons[0], { key: 'Enter' });
    expect(pushMock).toHaveBeenCalledWith('/findings?repository=acme%2Fbilling');
  });

  it('renders the root/container node without crashing (renderNode root-guard)', () => {
    // The mock invokes content() for a rootless node (no repository/totalCost).
    // The guard must skip it (render an empty <g/>) — otherwise fmtUsd(undefined)
    // throws and the whole treemap unmounts. Button count stays = real cells.
    expect(() => render(<CostHotspotTreemap rects={RECTS} />)).not.toThrow();
    expect(screen.getAllByRole('button')).toHaveLength(RECTS.length);
  });

  it('disables the Recharts cell-tween (isAnimationActive=false) so the D2 CSS rank reveal owns the entrance', () => {
    // D2 — the per-cell reveal is driven by the .mg-cell-reveal CSS keyframe
    // (rank-staggered animationDelay), not Recharts' built-in node tween.
    render(<CostHotspotTreemap rects={RECTS} />);
    expect(screen.getByTestId('treemap-svg').getAttribute('data-animation')).toBe('false');
  });

  it('applies the mg-cell-reveal class with a rank-ordered animationDelay (largest cost first)', () => {
    // RECTS is already DESC by totalCost (billing 8000 > api 4000 > auth 2000),
    // so ranks are 0,1,2 and delays are 0ms,40ms,80ms.
    render(<CostHotspotTreemap rects={RECTS} />);
    const billing = document.querySelector('[data-repository="acme/billing"]') as HTMLElement;
    const api = document.querySelector('[data-repository="acme/api"]') as HTMLElement;
    const auth = document.querySelector('[data-repository="acme/auth"]') as HTMLElement;
    for (const el of [billing, api, auth]) {
      expect(el).not.toBeNull();
      expect(el.classList.contains('mg-cell-reveal')).toBe(true);
    }
    expect(billing.style.animationDelay).toBe('0ms');
    expect(api.style.animationDelay).toBe('40ms');
    expect(auth.style.animationDelay).toBe('80ms');
  });

  it('keeps a zero-weight unavailable repository visible without drawing or ranking it', () => {
    const unavailable: TreemapRect = {
      repository: 'acme/withheld', totalCost: 0, findingCount: 2, criticalCount: 1, highCount: 0,
      coverage: { knownTotal: 0, knownCount: 0, withheldCount: 2, unknownCount: 0, totalCount: 2 },
      densityBucket: 5, x0: 800, y0: 0, x1: 800, y1: 400,
    };
    render(<CostHotspotTreemap rects={[RECTS[0], unavailable]} />);

    expect(screen.getByTestId('treemap-svg')).toHaveAttribute('data-repositories', 'acme/billing');
    expect(document.querySelector('[data-repository="acme/withheld"]')).toBeNull();
    const zeroWeightList = screen.getByTestId('cost-hotspot-zero-weight-repositories');
    expect(zeroWeightList).toHaveTextContent('acme/withheld');
    expect(zeroWeightList).toHaveTextContent('estimate withheld');
    expect(screen.getByRole('application')).not.toContainElement(screen.getByRole('button', { name: /acme\/withheld/i }));
    expect(screen.getByRole('row', { name: /acme\/withheld.*estimate withheld/i })).toBeInTheDocument();
  });

  it('does not call an all-unavailable population zero, quiet, clean, or no exposure', () => {
    render(<CostHotspotTreemap rects={[
      { repository: 'acme/unknown', totalCost: 0, findingCount: 2, criticalCount: 0, highCount: 1, coverage: { knownTotal: 0, knownCount: 0, withheldCount: 0, unknownCount: 2, totalCount: 2 }, densityBucket: 2, x0: 0, y0: 0, x1: 0, y1: 0 },
      { repository: 'acme/withheld', totalCost: 0, findingCount: 1, criticalCount: 1, highCount: 0, coverage: { knownTotal: 0, knownCount: 0, withheldCount: 1, unknownCount: 0, totalCount: 1 }, densityBucket: 5, x0: 0, y0: 0, x1: 0, y1: 0 },
    ]} />);

    expect(screen.getByTestId('cost-hotspot-zero-area-state')).toHaveTextContent('Repository cost map unavailable');
    expect(screen.queryByRole('application')).not.toBeInTheDocument();
    expect(screen.getByText(/estimate unavailable for 2 findings/i)).toBeInTheDocument();
    expect(screen.queryByText(/no repository cost exposure|cost map quiet|clean/i)).not.toBeInTheDocument();
    expect(document.body.textContent).not.toContain('$0');

    const listButton = screen.getByRole('button', { name: /acme\/unknown/i });
    const arrow = new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true });
    listButton.dispatchEvent(arrow);
    expect(arrow.defaultPrevented).toBe(false);
  });

  it('renders a complete active zero as an honest zero posture and lists the repository', () => {
    render(<CostHotspotTreemap rects={[
      { repository: 'acme/zero', totalCost: 0, findingCount: 2, criticalCount: 0, highCount: 1, coverage: { knownTotal: 0, knownCount: 2, withheldCount: 0, unknownCount: 0, totalCount: 2 }, densityBucket: 2, x0: 0, y0: 0, x1: 0, y1: 0 },
    ]} />);

    expect(screen.getByTestId('cost-hotspot-zero-area-state')).toHaveTextContent('Stated repository cost: $0');
    expect(screen.getByTestId('cost-hotspot-zero-weight-repositories')).toHaveTextContent('acme/zero');
    expect(screen.getByRole('row', { name: /acme\/zero.*\$0/i })).toBeInTheDocument();
    expect(screen.queryByText(/unavailable/i)).not.toBeInTheDocument();
  });

  it('keeps fail-closed missing-marker coverage visible as unavailable', () => {
    render(<CostHotspotTreemap rects={[
      { repository: 'acme/legacy', totalCost: 0, findingCount: 3, criticalCount: 0, highCount: 1, coverage: { knownTotal: 0, knownCount: 0, withheldCount: 0, unknownCount: 3, totalCount: 3 }, densityBucket: 2, x0: 0, y0: 0, x1: 0, y1: 0 },
    ]} />);
    expect(screen.getByTestId('cost-hotspot-zero-weight-repositories')).toHaveTextContent('estimate unavailable');
    expect(screen.getByRole('row', { name: /acme\/legacy.*estimate unavailable/i })).toBeInTheDocument();
  });
});
