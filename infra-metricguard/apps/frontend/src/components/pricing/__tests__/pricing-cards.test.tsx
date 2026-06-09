import { describe, it, expect } from 'vitest';
import { render, screen, within, fireEvent } from '@testing-library/react';
import { PricingCards } from '../pricing-cards';

describe('<PricingCards />', () => {
  it('renders both prices above the fold ($50 and $999)', () => {
    render(<PricingCards />);
    expect(screen.getByText('$50')).toBeInTheDocument();
    expect(screen.getByText('$999')).toBeInTheDocument();
  });

  it('Enterprise card carries the "For CI/CD at scale" restraint badge (was "Most popular" pre-2026-06-09)', () => {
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

  it('Enterprise card CTA is "Email sales" linking to mailto:sales@metricguard.io', () => {
    render(<PricingCards />);
    const ent = screen.getByTestId('pricing-card-enterprise');
    const cta = within(ent).getByRole('link', { name: /email sales/i });
    expect(cta.getAttribute('href')).toMatch(/^mailto:sales@metricguard\.io/);
  });

  it('price numbers use tabular-nums so digits do not jitter', () => {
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

  // Task 5.8 — Annual toggle actually recomputes prices.
  describe('Annual billing toggle (Task 5.8)', () => {
    it('Enterprise price drops from $999/mo to $799/mo when Annual is selected', () => {
      render(<PricingCards />);
      const enterprisePrice = screen.getByTestId('tier-enterprise-price');
      expect(enterprisePrice).toHaveTextContent('$999');

      fireEvent.click(screen.getByRole('button', { name: /^Annual$/ }));

      expect(enterprisePrice).toHaveTextContent('$799');
    });

    it('Enterprise price returns to $999/mo when Monthly is reselected', () => {
      render(<PricingCards />);
      const enterprisePrice = screen.getByTestId('tier-enterprise-price');

      fireEvent.click(screen.getByRole('button', { name: /^Annual$/ }));
      expect(enterprisePrice).toHaveTextContent('$799');

      fireEvent.click(screen.getByRole('button', { name: /^Monthly$/ }));
      expect(enterprisePrice).toHaveTextContent('$999');
    });

    it('PAYG per-scan price stays at $50 regardless of billing period', () => {
      render(<PricingCards />);
      const payg = screen.getByTestId('pricing-card-payg');
      expect(within(payg).getByText('$50')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: /^Annual$/ }));

      expect(within(payg).getByText('$50')).toBeInTheDocument();
    });
  });
});
