import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import {
  XrayPhaseContext,
  XrayReducedMotionContext,
  useXrayPhase,
  useXrayReducedMotion,
} from '../xray-trace-context';
import { XRAY_FINAL_PHASE } from '../use-xray-trace-sequence';

function PhaseProbe() {
  const phase = useXrayPhase();
  const reduce = useXrayReducedMotion();
  return <div data-testid="probe">{phase}|{reduce ? 'reduce' : 'animate'}</div>;
}

describe('xray-trace-context', () => {
  it('defaults phase to XRAY_FINAL_PHASE and reducedMotion to true when no provider', () => {
    render(<PhaseProbe />);
    expect(screen.getByTestId('probe').textContent).toBe(`${XRAY_FINAL_PHASE}|reduce`);
  });

  it('reads provided phase + reducedMotion', () => {
    render(
      <XrayReducedMotionContext.Provider value={false}>
        <XrayPhaseContext.Provider value="pulse_sink">
          <PhaseProbe />
        </XrayPhaseContext.Provider>
      </XrayReducedMotionContext.Provider>,
    );
    expect(screen.getByTestId('probe').textContent).toBe('pulse_sink|animate');
  });
});
