import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { PricingCards } from '../pricing-cards';

describe('<PricingCards />', () => {
  it('renders both prices on the card ($50 and $999)', () => {
    render(<PricingCards />);
    expect(screen.getByText('$50')).toBeInTheDocument();
    expect(screen.getByText('$999')).toBeInTheDocument();
  });

  it('Enterprise card carries the "For CI/CD at scale" restraint badge', () => {
    render(<PricingCards />);
    const enterprise = screen.getByTestId('pricing-card-enterprise');
    expect(within(enterprise).getByText(/for ci\/cd at scale/i)).toBeInTheDocument();
  });

  it('Credits card primary CTA links to /sign-up?plan=payg', () => {
    render(<PricingCards />);
    const payg = screen.getByTestId('pricing-card-payg');
    const cta = within(payg).getByRole('link', { name: /buy credits/i });
    expect(cta).toHaveAttribute('href', '/sign-up?plan=payg');
  });

  // 2026-06-09 — Enterprise card returned to a single email-only CTA on
  // /pricing. The "Buy Enterprise" self-serve checkout button briefly
  // shipped earlier the same day but was reverted as part of the pricing
  // polish pass to keep the surface aligned with "Keep email-only CTA"
  // (the email channel is sales@metricguard.io → contact@metricguard.io
  // after the rename).
  it('Enterprise card CTA "Email sales" links to mailto:contact@metricguard.io', () => {
    render(<PricingCards />);
    const ent = screen.getByTestId('pricing-card-enterprise');
    const cta = within(ent).getByRole('link', { name: /email sales/i });
    expect(cta.getAttribute('href')).toMatch(/^mailto:contact@metricguard\.io/);
  });

  it('Enterprise card does NOT expose a self-serve "Buy Enterprise" button (email-only CTA)', () => {
    render(<PricingCards />);
    const ent = screen.getByTestId('pricing-card-enterprise');
    expect(within(ent).queryByRole('link', { name: /buy enterprise/i })).toBeNull();
  });

  it('Enterprise card leads with a value headline, NOT the $999 number', () => {
    render(<PricingCards />);
    const ent = screen.getByTestId('pricing-card-enterprise');
    // Headline: "Unlimited CI/CD scans. Every PR, every repo." rendered as h3
    const headline = within(ent).getByRole('heading', { level: 3 });
    expect(headline.textContent).toMatch(/unlimited ci\/cd scans/i);
    expect(headline.textContent).toMatch(/every pr, every repo/i);
    // The $999 is demoted to font-mono text-base supporting text (not the
    // giant clamp(56-96px) hero-price block it was before 2026-06-09).
    const price = within(ent).getByTestId('tier-enterprise-price');
    expect(price.className).not.toMatch(/text-\[clamp\(/);
    expect(price.className).toMatch(/text-base/);
  });

  it('Credits-card $50 price keeps tabular-nums so digits do not jitter', () => {
    render(<PricingCards />);
    const payg = screen.getByText('$50');
    expect(payg.className).toMatch(/tabular-nums/);
  });

  it('Enterprise card has the rationed glow ring class', () => {
    render(<PricingCards />);
    const enterprise = screen.getByTestId('pricing-card-enterprise');
    // glow-md is the locked class from Spec 1 brand kit (rationed: 1 per page)
    expect(enterprise.className).toMatch(/glow-md/);
  });

  // 2026-06-09 — BillingToggle removed: it was display-only (no
  // STRIPE_PRICE_ENTERPRISE_ANNUAL SKU wired into checkout). Restore the
  // toggle the day the annual SKU ships.
  it('does NOT render a Monthly / Annual billing toggle (unwired to real checkout)', () => {
    render(<PricingCards />);
    expect(screen.queryByRole('button', { name: /^Annual$/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Monthly$/ })).toBeNull();
  });
});
