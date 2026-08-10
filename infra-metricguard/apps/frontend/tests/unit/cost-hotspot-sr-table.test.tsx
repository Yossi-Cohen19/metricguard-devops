import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { CostHotspotSrTable } from '@/components/charts/cost-hotspot-sr-table';
import type { TreemapRect } from '@/lib/treemap/layout';

const RECTS: TreemapRect[] = [
  { repository: 'acme/billing', totalCost: 8000, findingCount: 40, criticalCount: 10, highCount: 30, coverage: { knownTotal: 8000, knownCount: 40, withheldCount: 0, unknownCount: 0, totalCount: 40 }, densityBucket: 5, x0: 0, y0: 0, x1: 400, y1: 300 },
  { repository: 'acme/api',     totalCost: 4000, findingCount: 20, criticalCount: 2,  highCount: 8,  coverage: { knownTotal: 4000, knownCount: 20, withheldCount: 0, unknownCount: 0, totalCount: 20 }, densityBucket: 3, x0: 400, y0: 0, x1: 600, y1: 300 },
  { repository: 'acme/auth',    totalCost: 0,    findingCount: 0,  criticalCount: 0,  highCount: 0,  coverage: { knownTotal: 0, knownCount: 0, withheldCount: 0, unknownCount: 0, totalCount: 0 }, densityBucket: 0, x0: 600, y0: 0, x1: 600, y1: 300 },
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

  it('exposes complete zero, mixed, withheld, and unknown states without stale dollars', () => {
    const states: TreemapRect[] = [
      { repository: 'acme/zero', totalCost: 0, findingCount: 2, criticalCount: 0, highCount: 1, coverage: { knownTotal: 0, knownCount: 2, withheldCount: 0, unknownCount: 0, totalCount: 2 }, densityBucket: 2, x0: 0, y0: 0, x1: 0, y1: 0 },
      { repository: 'acme/mixed', totalCost: 500, findingCount: 4, criticalCount: 1, highCount: 1, coverage: { knownTotal: 500, knownCount: 2, withheldCount: 1, unknownCount: 1, totalCount: 4 }, densityBucket: 3, x0: 0, y0: 0, x1: 100, y1: 100 },
      { repository: 'acme/withheld', totalCost: 9999, findingCount: 2, criticalCount: 0, highCount: 1, coverage: { knownTotal: 9999, knownCount: 0, withheldCount: 2, unknownCount: 0, totalCount: 2 }, densityBucket: 2, x0: 0, y0: 0, x1: 0, y1: 0 },
      { repository: 'acme/unknown', totalCost: 8888, findingCount: 2, criticalCount: 0, highCount: 1, coverage: { knownTotal: 8888, knownCount: 0, withheldCount: 0, unknownCount: 2, totalCount: 2 }, densityBucket: 2, x0: 0, y0: 0, x1: 0, y1: 0 },
    ];
    render(<CostHotspotSrTable rects={states} />);

    const rows = screen.getAllByRole('row');
    expect(within(rows[1]).getByText('$0')).toBeInTheDocument();
    expect(within(rows[2]).getByText(/\$500 known/i)).toHaveTextContent('estimate withheld');
    expect(within(rows[2]).getByText(/\$500 known/i)).toHaveTextContent('estimate unavailable');
    expect(within(rows[3]).getByText(/estimate withheld/i)).toBeInTheDocument();
    expect(within(rows[4]).getByText(/estimate unavailable/i)).toBeInTheDocument();
    expect(screen.queryByText(/\$9,999|\$8,888/)).not.toBeInTheDocument();
  });
});
