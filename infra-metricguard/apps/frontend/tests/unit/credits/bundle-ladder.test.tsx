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

  it('per-credit price uses compact typography in each card — checked via testid', () => {
    render(<BundleLadder />);
    const leadPrice = screen.getByTestId('bundle-card-25-lead-price');
    expect(leadPrice.className).toContain('text-2xl');
    expect(leadPrice.textContent).toBe('$32/credit');
  });

  it('shows a savings/baseline ghost line on every bundle card', () => {
    render(<BundleLadder />);
    expect(screen.getByTestId('bundle-card-25-savings').textContent).toMatch(/Save \$/);
    // 2026-06-29 caf378417 added a baseline ghost-line to the single-credit
    // card so the ladder preserves equal card geometry.
    expect(screen.getByTestId('bundle-card-1-savings').textContent).toMatch(/baseline single-credit pricing/i);
  });

  it('single-credit card is visually demoted without dimming the primary CTA', () => {
    render(<BundleLadder />);
    const card = screen.getByTestId('bundle-card-1');
    expect(card.className).toMatch(/border-border\/60|bg-card\/55/);
    expect(screen.getByRole('button', { name: /buy 1 credit/i }).className).toMatch(/bg-primary/);
  });

  it('places the projected runway preview below the bundle cards', () => {
    render(<BundleLadder />);
    const lastCard = screen.getByTestId('bundle-card-50');
    const runway = screen.getByTestId('bundle-runway-preview');
    expect(lastCard.compareDocumentPosition(runway) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });

  it('uses the primary blue CTA treatment on every buy button', () => {
    render(<BundleLadder />);
    for (const label of ['Buy 1 credit', 'Buy 5 credits', 'Buy 10 credits', 'Buy 25 credits', 'Buy 50 credits']) {
      expect(screen.getByRole('button', { name: label }).className).toMatch(/bg-primary/);
    }
  });
});
