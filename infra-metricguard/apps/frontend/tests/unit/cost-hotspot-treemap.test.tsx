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
      <svg data-testid="treemap-svg" data-animation={String(isAnimationActive)} width={800} height={400}>
        {data.map((d) => content({ ...d, x: d.x0, y: d.y0, width: d.x1 - d.x0, height: d.y1 - d.y0 }))}
      </svg>
    ),
    ResponsiveContainer: ({ children }: { children: React.ReactNode }) => <div data-testid="rc">{children}</div>,
  };
});

import { CostHotspotTreemap } from '@/components/charts/cost-hotspot-treemap.client';

const RECTS: TreemapRect[] = [
  { repository: 'acme/billing', totalCost: 8000, findingCount: 40, criticalCount: 10, highCount: 30, densityBucket: 5, x0: 0,   y0: 0, x1: 400, y1: 300 },
  { repository: 'acme/api',     totalCost: 4000, findingCount: 20, criticalCount: 2,  highCount: 8,  densityBucket: 3, x0: 400, y0: 0, x1: 600, y1: 300 },
  { repository: 'acme/auth',    totalCost: 2000, findingCount: 5,  criticalCount: 0,  highCount: 2,  densityBucket: 2, x0: 600, y0: 0, x1: 800, y1: 300 },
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

  it('passes isAnimationActive="auto" so Recharts honors prefers-reduced-motion', () => {
    render(<CostHotspotTreemap rects={RECTS} />);
    expect(screen.getByTestId('treemap-svg').getAttribute('data-animation')).toBe('auto');
  });
});
