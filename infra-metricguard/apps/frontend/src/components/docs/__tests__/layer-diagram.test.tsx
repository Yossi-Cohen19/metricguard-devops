import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { LayerDiagram } from '../layer-diagram';
import { SHARED_TRUST_NUMBERS as S } from '@/lib/marketing/trust-numbers';

describe('<LayerDiagram>', () => {
  it('renders all 5 numbered layer circles', () => {
    render(<LayerDiagram />);
    for (const n of ['1', '2', '3', '4', '5']) {
      expect(screen.getByLabelText(`Layer ${n}`)).toBeInTheDocument();
    }
  });
  // Rules-count assertion binds to trust-numbers.ts rather than a literal: the
  // old pin (2,063) was the pre-rules-precision-campaign figure and went stale
  // when the canonical count became 2,004.
  it('emits per-layer inline stat badges (rules / 22 / 5 / 4 / 80+)', () => {
    render(<LayerDiagram />);
    expect(screen.getByText(new RegExp(`${S.rulesCount} rules`, 'i'))).toBeInTheDocument();
    expect(screen.getByText(/22 engines/i)).toBeInTheDocument();
    expect(screen.getByText(/5 engines/i)).toBeInTheDocument();
    expect(screen.getByText(/80\+ heuristics/i)).toBeInTheDocument();
  });
  it('renders hairline connector between rows (border-l rail element present)', () => {
    const { container } = render(<LayerDiagram />);
    expect(container.querySelector('.mg-layer-rail')).not.toBeNull();
  });
});
