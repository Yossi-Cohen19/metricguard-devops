import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import TermsPage from '@/app/(public)/terms/page';

describe('<TermsPage />', () => {
  it('states the completed-scan credit contract', () => {
    render(<TermsPage />);

    expect(screen.getByText(/completed Credits scan uses one credit/)).toBeTruthy();
    expect(screen.getByText(/does not add another charge/)).toBeTruthy();
    expect(screen.getByText(/delivery fails, the completed scan credit remains used/)).toBeTruthy();
    expect(screen.getByText(/standalone upload without a scan receipt is metered separately/)).toBeTruthy();
    expect(screen.getByText(/cannot be redeemed.*rejects the upload instead of falling back to a new charge/)).toBeTruthy();
  });

  // P8-LGL-010: the contracting party must be identifiable on the page.
  it('identifies the contracting legal entity', () => {
    render(<TermsPage />);
    const party = screen.getByText(/agreement between the customer and MetricGuard, Corp\./);
    expect(party.textContent).toContain('a Delaware corporation');
    expect(party.textContent).toContain('131 Continental Dr, Suite 305, Newark, DE 19713, USA');
  });

  it('routes service and security matters to support and business matters to contact', () => {
    const { container } = render(<TermsPage />);

    expect(screen.getByRole('link', { name: 'support@metricguard.io' })).toHaveAttribute(
      'href',
      'mailto:support@metricguard.io',
    );
    expect(screen.getByRole('link', { name: 'contact@metricguard.io' })).toHaveAttribute(
      'href',
      'mailto:contact@metricguard.io',
    );
    expect(container.textContent).not.toContain(['security', 'metricguard.io'].join('@'));
  });
});
