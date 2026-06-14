import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { SeeItRunPhaseContext, useSeeItRunPhase } from '../see-it-run-phase-context';

function Probe() {
  return <span data-testid="phase">{useSeeItRunPhase()}</span>;
}

describe('see-it-run phase context', () => {
  it('defaults to final phase 5 when no provider (static fallback)', () => {
    render(<Probe />);
    expect(screen.getByTestId('phase').textContent).toBe('5');
  });
  it('provides the current phase to consumers', () => {
    render(
      <SeeItRunPhaseContext.Provider value={2}>
        <Probe />
      </SeeItRunPhaseContext.Provider>,
    );
    expect(screen.getByTestId('phase').textContent).toBe('2');
  });
});
