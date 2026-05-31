import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { QuickWinsStagger } from '@/components/quick-wins/quick-wins-stagger.client';

describe('QuickWinsStagger', () => {
  it('renders children inside a motion list when prefers-reduced-motion is false', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
    render(
      <QuickWinsStagger>
        <li data-testid="row">A</li>
        <li data-testid="row">B</li>
      </QuickWinsStagger>,
    );
    expect(screen.getAllByTestId('row')).toHaveLength(2);
    vi.unstubAllGlobals();
  });

  it('still renders all children when prefers-reduced-motion is true (no entrance suppression)', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
    render(
      <QuickWinsStagger>
        <li data-testid="row">X</li>
        <li data-testid="row">Y</li>
      </QuickWinsStagger>,
    );
    expect(screen.getAllByTestId('row')).toHaveLength(2);
    vi.unstubAllGlobals();
  });
});
