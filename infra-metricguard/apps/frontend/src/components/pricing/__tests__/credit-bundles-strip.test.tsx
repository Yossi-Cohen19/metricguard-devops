import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { CreditBundlesStrip } from '../credit-bundles-strip';
import { CREDIT_BUNDLES } from '@/lib/pricing';

describe('<CreditBundlesStrip />', () => {
  it('renders 5 bundle pills sourced from CREDIT_BUNDLES (single source of truth)', () => {
    render(<CreditBundlesStrip />);
    const pills = screen.getAllByTestId('credit-bundle-pill');
    expect(pills).toHaveLength(CREDIT_BUNDLES.length);
    expect(pills).toHaveLength(5);
  });

  it('renders the 2026-07-06 per-scan ladder down to $15.00', () => {
    render(<CreditBundlesStrip />);
    for (const expected of ['$25.00', '$20.00', '$17.50', '$16.00', '$15.00']) {
      expect(screen.getAllByText(expected).length).toBeGreaterThan(0);
    }
  });

  it('eyebrow reads "Credits never expire" — prominent', () => {
    render(<CreditBundlesStrip />);
    expect(screen.getByText(/credits never expire/i)).toBeInTheDocument();
  });

  it('each pill CTA links to /sign-up?plan=payg&bundle=<size>', () => {
    render(<CreditBundlesStrip />);
    const fiftyPill = screen.getByTestId('credit-bundle-pill-50');
    const cta = fiftyPill.tagName === 'A' ? fiftyPill : within(fiftyPill).getByRole('link');
    expect(cta).toHaveAttribute('href', '/sign-up?plan=payg&bundle=50');
  });

  it('each pill carries the bundle-pill-glow hover-glow class (Spec §5.2 PAYG row glow)', () => {
    render(<CreditBundlesStrip />);
    const pill = screen.getByTestId('credit-bundle-pill-25');
    expect(pill.className).toMatch(/bundle-pill-glow/);
  });
});
