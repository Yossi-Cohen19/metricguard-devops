import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { LayerDiagram } from '../layer-diagram';

describe('<LayerDiagram>', () => {
  it('renders all 5 numbered layer circles', () => {
    render(<LayerDiagram />);
    for (const n of ['1', '2', '3', '4', '5']) {
      expect(screen.getByLabelText(`Layer ${n}`)).toBeInTheDocument();
    }
  });
  it('emits per-layer inline stat badges (2,063 / 22 / 5 / 4 / 80+)', () => {
    render(<LayerDiagram />);
    expect(screen.getByText(/2,063 rules/i)).toBeInTheDocument();
    expect(screen.getByText(/22 engines/i)).toBeInTheDocument();
    expect(screen.getByText(/5 engines/i)).toBeInTheDocument();
    expect(screen.getByText(/80\+ heuristics/i)).toBeInTheDocument();
  });
  it('renders hairline connector between rows (border-l rail element present)', () => {
    const { container } = render(<LayerDiagram />);
    expect(container.querySelector('.mg-layer-rail')).not.toBeNull();
  });
});
