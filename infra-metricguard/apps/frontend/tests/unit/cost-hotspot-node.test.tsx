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
    renderNode({ ...BASE, findingCount: 0, criticalCount: 0, highCount: 0, densityBucket: 0, x: 0, y: 0, width: 400, height: 300 });
    const rect = screen.getByRole('button').querySelector('rect');
    expect(rect?.getAttribute('fill')).toContain('--mg-density-clean');
  });
});
