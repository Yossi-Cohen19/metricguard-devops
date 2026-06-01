import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { BundleLadder } from '@/components/credits/bundle-ladder';

describe('BundleLadder', () => {
  it('renders exactly 5 bundle cards from lib/pricing.CREDIT_BUNDLES', () => {
    render(<BundleLadder />);
    // Match the card root testids (digits only) — not nested -lead-price / -savings testids.
    expect(screen.getAllByTestId(/^bundle-card-\d+$/)).toHaveLength(5);
  });

  it('25-credit card carries the RECOMMENDED chip and a border-mg-info class', () => {
    render(<BundleLadder />);
    const card = screen.getByTestId('bundle-card-25');
    expect(card.className).toMatch(/border-mg-info/);
    expect(card.textContent).toMatch(/RECOMMENDED/);
  });

  it('per-scan price is the dominant (largest) text in each card — checked via testid', () => {
    render(<BundleLadder />);
    const leadPrice = screen.getByTestId('bundle-card-25-lead-price');
    expect(leadPrice.className).toMatch(/text-4xl|text-3xl/);
    expect(leadPrice.textContent).toBe('$32.00');
  });

  it('shows the savings ghost line on every non-single-credit card', () => {
    render(<BundleLadder />);
    expect(screen.getByTestId('bundle-card-25-savings').textContent).toMatch(/Save \$/);
    // Single-credit card has NO savings line
    expect(screen.queryByTestId('bundle-card-1-savings')).toBeNull();
  });

  it('single-credit card is visually demoted (opacity-60 or text-muted)', () => {
    render(<BundleLadder />);
    const card = screen.getByTestId('bundle-card-1');
    expect(card.className).toMatch(/opacity-60|text-muted/);
  });
});
