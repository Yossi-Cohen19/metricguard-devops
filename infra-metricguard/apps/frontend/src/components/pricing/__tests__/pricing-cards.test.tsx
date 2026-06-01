import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { PricingCards } from '../pricing-cards';

describe('<PricingCards />', () => {
  it('renders both prices above the fold ($50 and $999)', () => {
    render(<PricingCards />);
    expect(screen.getByText('$50')).toBeInTheDocument();
    expect(screen.getByText('$999')).toBeInTheDocument();
  });

  it('Enterprise card carries the MOST POPULAR badge', () => {
    render(<PricingCards />);
    const enterprise = screen.getByTestId('pricing-card-enterprise');
    expect(within(enterprise).getByText(/most popular/i)).toBeInTheDocument();
  });

  it('PAYG card primary CTA links to /sign-up?plan=payg', () => {
    render(<PricingCards />);
    const payg = screen.getByTestId('pricing-card-payg');
    const cta = within(payg).getByRole('link', { name: /buy a scan/i });
    expect(cta).toHaveAttribute('href', '/sign-up?plan=payg');
  });

  it('Enterprise card CTA links to mailto enterprise sales', () => {
    render(<PricingCards />);
    const ent = screen.getByTestId('pricing-card-enterprise');
    const cta = within(ent).getByRole('link', { name: /talk to sales/i });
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
});
