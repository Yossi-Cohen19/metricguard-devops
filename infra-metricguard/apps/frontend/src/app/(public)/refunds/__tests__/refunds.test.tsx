import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import RefundsPage from '@/app/(public)/refunds/page';

describe('<RefundsPage />', () => {
  // P8-LGL-010: purchases are made from a named legal entity; the page must say which.
  it('names the legal entity that purchases are made from', () => {
    render(<RefundsPage />);
    const scope = screen.getByText(/This policy applies to purchases from MetricGuard, Corp\./);
    expect(scope.textContent).toContain('a Delaware corporation');
    expect(scope.textContent).toContain('131 Continental Dr, Suite 305, Newark, DE 19713, USA');
  });

  it('states the credits, subscription, and exception posture', () => {
    render(<RefundsPage />);
    expect(screen.getByText(/Credit purchases are generally final once completed in Stripe/)).toBeTruthy();
    expect(screen.getByText(/Cancellation normally stops renewal at the end/)).toBeTruthy();
    expect(screen.getByText(/must be approved before money movement/)).toBeTruthy();
  });

  it('routes refund requests to the approved support mailbox', () => {
    render(<RefundsPage />);
    expect(screen.getByRole('link', { name: 'support@metricguard.io' })).toHaveAttribute(
      'href',
      'mailto:support@metricguard.io',
    );
  });
});
