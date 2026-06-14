import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ScanCompleteCard } from '../scan-complete-card';

describe('ScanCompleteCard', () => {
  it('shows grade F, blast radius, and the three signal buckets when classified', () => {
    render(<ScanCompleteCard classified />);
    expect(screen.getByText('F')).toBeTruthy();
    expect(screen.getByText(/\$244,660\/mo/)).toBeTruthy();
    expect(screen.getByText(/107/)).toBeTruthy();
    expect(screen.getByText(/True Danger/i)).toBeTruthy();
    expect(screen.getByText(/Noise/i)).toBeTruthy();
  });
});
