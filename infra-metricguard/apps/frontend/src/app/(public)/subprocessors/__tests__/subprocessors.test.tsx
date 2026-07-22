import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import SubprocessorsPage from '@/app/(public)/subprocessors/page';

describe('<SubprocessorsPage />', () => {
  it('lists only source-verified core providers', () => {
    render(<SubprocessorsPage />);

    expect(screen.getByText('Amazon Web Services')).toBeTruthy();
    expect(screen.getByText('Stripe')).toBeTruthy();
    expect(screen.getByText('Clerk')).toBeTruthy();
    expect(screen.getByText(/MetricGuard does not store full card details/)).toBeTruthy();
  });

  // P8-LGL-010: the controlling entity must be named on the subprocessor list.
  it('names the legal entity that engages the subprocessors', () => {
    render(<SubprocessorsPage />);
    const intro = screen.getByText(/uses service providers to operate the hosted/);
    expect(intro.textContent).toContain('MetricGuard, Corp.');
    expect(intro.textContent).toContain('a Delaware corporation');
  });

  it('separates customer-directed integrations from subprocessors', () => {
    const { container } = render(<SubprocessorsPage />);

    expect(screen.getByRole('heading', { name: 'Customer-Directed Integrations' })).toBeTruthy();
    expect(screen.getByText('Customer Slack')).toBeTruthy();
    expect(screen.getByText('Customer Jira')).toBeTruthy();
    expect(screen.getByText('Customer-selected telemetry providers')).toBeTruthy();
    expect(container.textContent).not.toContain(['Can', 'va'].join(''));
    expect(container.textContent).not.toContain(['Post', 'Hog'].join(''));
  });
});
