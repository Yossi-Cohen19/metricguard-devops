import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { SeeItRun } from '../see-it-run';

describe('SeeItRun (reduced-motion / final state)', () => {
  it('renders the full completed scene', () => {
    render(<SeeItRun forceReducedMotion />);
    expect(screen.getByText(/MetricGuard Enterprise/i)).toBeTruthy();
    expect(screen.getByText('Active Engines')).toBeTruthy();
    expect(screen.getByText('File Discovery')).toBeTruthy();
    expect(screen.getByText('F')).toBeTruthy();
    expect(screen.getByText(/BLOCKED/)).toBeTruthy();
  });
});
