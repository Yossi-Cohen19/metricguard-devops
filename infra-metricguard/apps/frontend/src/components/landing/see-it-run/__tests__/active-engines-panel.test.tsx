import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ActiveEnginesPanel } from '../active-engines-panel';

describe('ActiveEnginesPanel', () => {
  it('renders the four engine layers from data', () => {
    render(<ActiveEnginesPanel revealed />);
    expect(screen.getByText('Active Engines')).toBeTruthy();
    expect(screen.getByText('Semgrep AST')).toBeTruthy();
    expect(screen.getByText('22 DFA Engines')).toBeTruthy();
    expect(screen.getByText('Inter-Procedural Analyzers (2)')).toBeTruthy();
    expect(screen.getByText('Signal Classifier')).toBeTruthy();
    expect(screen.queryByText('YAML / JSON / TOML')).toBeNull();
    expect(screen.queryByText('Inter-Procedural (2)')).toBeNull();
  });
});
