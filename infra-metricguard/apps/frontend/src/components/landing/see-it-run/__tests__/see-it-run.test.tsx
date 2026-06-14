import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { SeeItRun } from '../see-it-run';

describe('SeeItRun (default-complete / no provider)', () => {
  it('renders the full completed scene when consumed without a provider', () => {
    // No SeeItRunPhaseContext.Provider → default value = FINAL_PHASE (5),
    // so every phase-gated child is revealed.
    render(<SeeItRun />);
    expect(screen.getByText(/MetricGuard Enterprise/i)).toBeTruthy();
    expect(screen.getByText('Active Engines')).toBeTruthy();
    expect(screen.getByText('File Discovery')).toBeTruthy();
    expect(screen.getByText('F')).toBeTruthy();
    expect(screen.getByText(/BLOCKED/)).toBeTruthy();
  });
  it('renders the "Representative output…" caption', () => {
    render(<SeeItRun />);
    expect(screen.getByTestId('see-it-run-caption').textContent)
      .toMatch(/Representative output from a real open-source scan\./);
  });
});
