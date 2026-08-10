import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { CostHotspotNode } from '@/components/charts/cost-hotspot-node';

function renderNode(props: Parameters<typeof CostHotspotNode>[0]) {
  return render(
    <svg width={800} height={400}>
      <CostHotspotNode {...props} />
    </svg>,
  );
}

const BASE = {
  repository: 'acme/billing',
  totalCost: 8000,
  findingCount: 40,
  criticalCount: 10,
  highCount: 30,
  densityBucket: 5 as const,
  coverage: { knownTotal: 8000, knownCount: 40, withheldCount: 0, unknownCount: 0, totalCount: 40 },
  isFocused: false,
  onFocus: () => {},
  onActivate: () => {},
};

describe('CostHotspotNode', () => {
  it('renders a <g role="button"> with descriptive aria-label and fill from density var', () => {
    renderNode({ ...BASE, x: 0, y: 0, width: 400, height: 300 });
    const g = screen.getByRole('button', { name: /acme\/billing.*\$8,?000.*40 findings/i });
    const rect = g.querySelector('rect');
    expect(rect?.getAttribute('fill')).toContain('--mg-density-5');
  });

  it('uses tabIndex 0 when focused and -1 otherwise (roving tabindex pattern)', () => {
    const { rerender } = renderNode({ ...BASE, x: 0, y: 0, width: 400, height: 300, isFocused: true });
    expect(screen.getByRole('button').getAttribute('tabindex')).toBe('0');
    rerender(<svg width={800} height={400}><CostHotspotNode {...BASE} x={0} y={0} width={400} height={300} isFocused={false} /></svg>);
    expect(screen.getByRole('button').getAttribute('tabindex')).toBe('-1');
  });

  it('shows repo + cost + finding count text when the cell is large (>=160x80)', () => {
    renderNode({ ...BASE, x: 0, y: 0, width: 400, height: 300 });
    expect(screen.getByText(/acme\/billing/i)).toBeInTheDocument();
    expect(screen.getByText(/\$8,000/)).toBeInTheDocument();
    expect(screen.getByText(/40 findings/i)).toBeInTheDocument();
  });

  it('renders only the repo name when the cell is tiny (<60x30)', () => {
    renderNode({ ...BASE, x: 0, y: 0, width: 50, height: 25 });
    expect(screen.queryByText(/40 findings/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/\$8,000/)).not.toBeInTheDocument();
  });

  it('uses the clean swatch (density-0) when there are zero findings', () => {
    renderNode({ ...BASE, findingCount: 0, criticalCount: 0, highCount: 0, densityBucket: 0, coverage: { knownTotal: 0, knownCount: 0, withheldCount: 0, unknownCount: 0, totalCount: 0 }, x: 0, y: 0, width: 400, height: 300 });
    const rect = screen.getByRole('button').querySelector('rect');
    expect(rect?.getAttribute('fill')).toContain('--mg-density-clean');
  });

  it('renders complete active zero as $0 rather than unavailable', () => {
    renderNode({
      ...BASE,
      totalCost: 0,
      findingCount: 2,
      coverage: { knownTotal: 0, knownCount: 2, withheldCount: 0, unknownCount: 0, totalCount: 2 },
      x: 0, y: 0, width: 400, height: 300,
    });
    expect(screen.getByText('$0')).toBeInTheDocument();
    expect(screen.getByRole('button')).toHaveAccessibleName(/\$0 per month, 2 findings/i);
  });

  it('shows and announces a mixed known subtotal without claiming completeness', () => {
    renderNode({
      ...BASE,
      totalCost: 500,
      findingCount: 4,
      coverage: { knownTotal: 500, knownCount: 2, withheldCount: 1, unknownCount: 1, totalCount: 4 },
      x: 0, y: 0, width: 400, height: 300,
    });
    expect(screen.getByText('$500 known')).toBeInTheDocument();
    expect(screen.getByText('1 withheld · 1 unavailable')).toBeInTheDocument();
    expect(screen.getByRole('button')).toHaveAccessibleName(/\$500 known.*estimate withheld.*estimate unavailable/i);
  });

  it('never exposes a stale positive for all-withheld coverage', () => {
    renderNode({
      ...BASE,
      totalCost: 9999,
      findingCount: 2,
      coverage: { knownTotal: 9999, knownCount: 0, withheldCount: 2, unknownCount: 0, totalCount: 2 },
      x: 0, y: 0, width: 400, height: 300,
    });
    expect(screen.getByText('Estimate withheld')).toBeInTheDocument();
    expect(screen.queryByText(/\$9,999/)).not.toBeInTheDocument();
    expect(screen.getByRole('button').getAttribute('aria-label')).not.toContain('$9,999');
  });

  it('renders unknown coverage as unavailable without a dollar claim', () => {
    renderNode({
      ...BASE,
      totalCost: 7777,
      findingCount: 2,
      coverage: { knownTotal: 7777, knownCount: 0, withheldCount: 0, unknownCount: 2, totalCount: 2 },
      x: 0, y: 0, width: 400, height: 300,
    });
    expect(screen.getByText('Estimate unavailable')).toBeInTheDocument();
    expect(screen.getByRole('button').getAttribute('aria-label')).not.toContain('$7,777');
  });
});
