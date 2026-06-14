import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { CliBanner } from '../cli-banner';

describe('CliBanner', () => {
  it('renders product name + version + engine summary', () => {
    render(<CliBanner />);
    expect(screen.getByText(/MetricGuard Enterprise/i)).toBeTruthy();
    expect(screen.getByText(/22 DFA/i)).toBeTruthy();
    expect(screen.getByText(/22 languages/i)).toBeTruthy();
  });
});
