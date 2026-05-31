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
    render(<CostHotspotTooltip active payload={[{ payload: { ...RECT, findingCount: 0, criticalCount: 0, highCount: 0, densityBucket: 0 } }]} />);
    expect(screen.getByText(/clean/i)).toBeInTheDocument();
  });
});
