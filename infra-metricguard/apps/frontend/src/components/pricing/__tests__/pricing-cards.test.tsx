import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { PricingCards } from '../pricing-cards';

describe('<PricingCards />', () => {
  it('renders both live prices on the card ($25 and $750)', () => {
    render(<PricingCards />);
    expect(screen.getByText('$25')).toBeInTheDocument();
    expect(screen.getByText('$750')).toBeInTheDocument();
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

  it('Credits card includes working CI and report capabilities', () => {
    render(<PricingCards />);
    const credits = screen.getByTestId('pricing-card-payg');
    expect(within(credits).getByText(/GitHub Action, changed-file scans, policies/i))
      .toBeInTheDocument();
    expect(within(credits).getByText(/Executive report and compliance evidence file/i))
      .toBeInTheDocument();
    expect(within(credits).getByText(/optional dashboard upload/i)).toBeInTheDocument();
  });

  it('Enterprise card presents only the approved differentiators', () => {
    render(<PricingCards />);
    const enterprise = screen.getByTestId('pricing-card-enterprise');
    expect(within(enterprise).getByText(/Unlimited scans and dashboard uploads/i))
      .toBeInTheDocument();
    expect(within(enterprise).getByText(/Staged-file scans and generated pull-request/i))
      .toBeInTheDocument();
    expect(within(enterprise).queryByText(/Executive reports and compliance evidence/i))
      .toBeNull();
  });

  // 2026-06-09 (v3) — Enterprise card primary CTA reinstated as the
  // self-serve "Buy Enterprise" Stripe checkout (/sign-up?plan=enterprise).
  // The email-sales fallback is preserved as inline supporting text
  // ("On-prem, air-gap, or volume above 50 credits? Email sales.") so
  // teams with arrangements still have a clear path, but the dominant
  // path is self-serve.
  it('Enterprise card primary CTA "Buy Enterprise" links to /sign-up?plan=enterprise (Stripe checkout)', () => {
    render(<PricingCards />);
    const ent = screen.getByTestId('pricing-card-enterprise');
    const cta = within(ent).getByRole('link', { name: /^buy enterprise$/i });
    expect(cta).toHaveAttribute('href', '/sign-up?plan=enterprise');
  });

  it('Enterprise card keeps an inline "Email sales" fallback for on-prem / air-gap / volume', () => {
    render(<PricingCards />);
    const ent = screen.getByTestId('pricing-card-enterprise');
    const fallback = within(ent).getByRole('link', { name: /^email sales$/i });
    expect(fallback.getAttribute('href')).toMatch(/^mailto:contact@metricguard\.io/);
    // The fallback is a small text link, not the primary button. It is always
    // underlined so the inline link does not depend on color alone.
    expect(fallback.className).toMatch(/text-emerald-200/);
    expect(fallback.className).toMatch(/underline/);
    expect(fallback.className).not.toMatch(/bg-emerald-500/);
  });

  it('Enterprise card leads with a value headline, NOT the price number', () => {
    render(<PricingCards />);
    const ent = screen.getByTestId('pricing-card-enterprise');
    // Headline: "Unlimited CI/CD scans. Every PR, every repo." rendered as h3
    const headline = within(ent).getByRole('heading', { level: 3 });
    expect(headline.textContent).toMatch(/unlimited ci\/cd scans/i);
    expect(headline.textContent).toMatch(/every pr, every repo/i);
    // The price is demoted to font-mono text-base supporting text (not the
    // giant clamp(56-96px) hero-price block it was before 2026-06-09).
    const price = within(ent).getByTestId('tier-enterprise-price');
    expect(price.className).not.toMatch(/text-\[clamp\(/);
    expect(price.className).toMatch(/text-base/);
  });

  it('Credits-card $25 price keeps tabular-nums so digits do not jitter', () => {
    render(<PricingCards />);
    const payg = screen.getByText('$25');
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
