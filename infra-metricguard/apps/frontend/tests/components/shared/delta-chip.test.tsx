import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { DeltaChip } from '@/components/shared/delta-chip';

describe('<DeltaChip />', () => {
  it('renders an upward currency delta with --mg-danger styling', () => {
    render(<DeltaChip current={1500} previous={1000} kind="currency" />);
    const chip = screen.getByTestId('delta-chip');
    expect(chip).toHaveTextContent('↑ $500 vs last period');
    expect(chip.className).toMatch(/text-mg-danger/);
    expect(chip.className).toMatch(/tabular-nums/);
  });

  it('renders a downward currency delta with --mg-ok styling', () => {
    render(<DeltaChip current={800} previous={1000} kind="currency" />);
    const chip = screen.getByTestId('delta-chip');
    expect(chip).toHaveTextContent('↓ $200 vs last period');
    expect(chip.className).toMatch(/text-mg-ok/);
  });

  it('renders a flat delta as muted no-change copy', () => {
    render(<DeltaChip current={1000} previous={1000} kind="currency" />);
    const chip = screen.getByTestId('delta-chip');
    expect(chip).toHaveTextContent('· no change');
    expect(chip.className).toMatch(/text-muted-foreground/);
  });

  it('formats counts (not currency) when kind="count"', () => {
    render(<DeltaChip current={6} previous={2} kind="count" />);
    expect(screen.getByTestId('delta-chip')).toHaveTextContent('↑ 4 vs last period');
  });

  it('exposes aria-label that includes direction word', () => {
    render(<DeltaChip current={1500} previous={1000} kind="currency" />);
    expect(screen.getByTestId('delta-chip')).toHaveAttribute('aria-label', expect.stringMatching(/increase/i));
  });
});
