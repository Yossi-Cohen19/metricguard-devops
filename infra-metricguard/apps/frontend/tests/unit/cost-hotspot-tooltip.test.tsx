import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { CostHotspotTooltip } from '@/components/charts/cost-hotspot-tooltip';
import type { TreemapRect } from '@/lib/treemap/layout';

const RECT: TreemapRect = {
  repository: 'acme/billing',
  totalCost: 8000,
  findingCount: 40,
  criticalCount: 10,
  highCount: 30,
  coverage: { knownTotal: 8000, knownCount: 40, withheldCount: 0, unknownCount: 0, totalCount: 40 },
  densityBucket: 5,
  x0: 0, y0: 0, x1: 400, y1: 300,
};

describe('CostHotspotTooltip', () => {
  it('renders nothing when inactive', () => {
    const { container } = render(<CostHotspotTooltip active={false} payload={[]} />);
    expect(container.firstChild).toBeNull();
  });

  it('renders nothing when payload is empty', () => {
    const { container } = render(<CostHotspotTooltip active payload={[]} />);
    expect(container.firstChild).toBeNull();
  });

  it('renders repo name, formatted cost, finding count, and per-severity breakdown', () => {
    render(<CostHotspotTooltip active payload={[{ payload: RECT }]} />);
    expect(screen.getByText('acme/billing')).toBeInTheDocument();
    expect(screen.getByText('$8,000/mo')).toBeInTheDocument();
    expect(screen.getByText(/40 findings/i)).toBeInTheDocument();
    expect(screen.getByText(/10 critical/i)).toBeInTheDocument();
    expect(screen.getByText(/30 high/i)).toBeInTheDocument();
  });

  it('shows the clean label when there are no findings', () => {
    render(<CostHotspotTooltip active payload={[{ payload: { ...RECT, totalCost: 0, findingCount: 0, criticalCount: 0, highCount: 0, coverage: { knownTotal: 0, knownCount: 0, withheldCount: 0, unknownCount: 0, totalCount: 0 }, densityBucket: 0 } }]} />);
    expect(screen.getByText(/clean/i)).toBeInTheDocument();
  });

  it('renders mixed coverage as a qualified known monthly subtotal', () => {
    render(<CostHotspotTooltip active payload={[{ payload: {
      ...RECT,
      totalCost: 500,
      findingCount: 4,
      coverage: { knownTotal: 500, knownCount: 2, withheldCount: 1, unknownCount: 1, totalCount: 4 },
    } }]} />);
    const amount = screen.getByText(/\$500\/mo known/i);
    expect(amount).toHaveTextContent('estimate withheld for 1 finding');
    expect(amount).toHaveTextContent('estimate unavailable for 1 finding');
    expect(amount).toHaveAttribute('data-cost-state', 'partial');
  });

  it('suppresses stale positives for all-withheld and all-unknown coverage', () => {
    const { rerender } = render(<CostHotspotTooltip active payload={[{ payload: {
      ...RECT,
      totalCost: 9999,
      findingCount: 2,
      coverage: { knownTotal: 9999, knownCount: 0, withheldCount: 2, unknownCount: 0, totalCount: 2 },
    } }]} />);
    expect(screen.getByText(/estimate withheld/i)).toHaveAttribute('data-cost-state', 'unavailable');
    expect(screen.queryByText(/\$9,999/)).not.toBeInTheDocument();

    rerender(<CostHotspotTooltip active payload={[{ payload: {
      ...RECT,
      totalCost: 8888,
      findingCount: 2,
      coverage: { knownTotal: 8888, knownCount: 0, withheldCount: 0, unknownCount: 2, totalCount: 2 },
    } }]} />);
    expect(screen.getByText(/estimate unavailable/i)).toHaveAttribute('data-cost-state', 'unavailable');
    expect(screen.queryByText(/\$8,888/)).not.toBeInTheDocument();
  });
});
