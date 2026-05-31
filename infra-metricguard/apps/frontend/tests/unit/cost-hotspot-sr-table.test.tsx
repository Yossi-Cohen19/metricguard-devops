import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { CostHotspotSrTable } from '@/components/charts/cost-hotspot-sr-table';
import type { TreemapRect } from '@/lib/treemap/layout';

const RECTS: TreemapRect[] = [
  { repository: 'acme/billing', totalCost: 8000, findingCount: 40, criticalCount: 10, highCount: 30, densityBucket: 5, x0: 0, y0: 0, x1: 400, y1: 300 },
  { repository: 'acme/api',     totalCost: 4000, findingCount: 20, criticalCount: 2,  highCount: 8,  densityBucket: 3, x0: 400, y0: 0, x1: 600, y1: 300 },
  { repository: 'acme/auth',    totalCost: 2000, findingCount: 0,  criticalCount: 0,  highCount: 0,  densityBucket: 0, x0: 600, y0: 0, x1: 800, y1: 300 },
];

describe('CostHotspotSrTable', () => {
  it('renders one row per repo plus a header row', () => {
    render(<CostHotspotSrTable rects={RECTS} />);
    const rows = screen.getAllByRole('row');
    expect(rows).toHaveLength(RECTS.length + 1);
  });

  it('exposes a caption that names the chart', () => {
    render(<CostHotspotSrTable rects={RECTS} />);
    expect(screen.getByText(/cost hotspot by repository/i)).toBeInTheDocument();
  });

  it('is visually hidden but accessible (sr-only class on the wrapper)', () => {
    const { container } = render(<CostHotspotSrTable rects={RECTS} />);
    expect(container.firstElementChild?.className).toMatch(/sr-only/);
  });

  it('renders dollar amounts and finding counts as text content', () => {
    render(<CostHotspotSrTable rects={RECTS} />);
    expect(screen.getByText('$8,000')).toBeInTheDocument();
    expect(screen.getByText('$4,000')).toBeInTheDocument();
    expect(screen.getByText('40')).toBeInTheDocument();
  });
});
