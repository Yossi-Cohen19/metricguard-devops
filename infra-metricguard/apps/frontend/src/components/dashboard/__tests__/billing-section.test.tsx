import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { BillingSection } from '@/components/dashboard/billing-section';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

describe('<BillingSection />', () => {
  it('keeps the credits wallet available for Enterprise orgs', () => {
    render(
      <BillingSection
        isAdmin
        tier="enterprise"
        stripeCustomerId="cus_test"
      />,
    );

    const link = screen.getByRole('link', { name: 'Buy credits →' });
    expect(link).toHaveAttribute('href', '/credits');
    expect(screen.getByText('Enterprise')).toBeInTheDocument();
  });

  it('shows Pay-as-you-Go Credits instead of Free for credits orgs', () => {
    render(
      <BillingSection
        isAdmin
        tier="credits"
        stripeCustomerId={null}
      />,
    );

    expect(screen.getByText('Pay-as-you-Go Credits')).toBeInTheDocument();
    expect(screen.queryByText('Free')).not.toBeInTheDocument();
  });
});
