import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import PrivacyPage from '@/app/(public)/privacy/page';

describe('<PrivacyPage />', () => {
  it('publishes the approved request, deletion, retention, and LCFL boundaries', () => {
    render(<PrivacyPage />);

    expect(screen.getByText(/Hosted scan reports are normally retained for 90 days/)).toBeTruthy();
    expect(screen.getByText(/authorized organization administrator may ask us to delete/)).toBeTruthy();
    expect(screen.getByText(/payment and accounting records, fraud and abuse records/)).toBeTruthy();
    expect(screen.getByText(/Backup copies age out under the applicable backup schedule/)).toBeTruthy();
    expect(screen.getByText(/support ticket and audit trail/)).toBeTruthy();
    expect(screen.getByText(/self-service privacy export or organization-deletion button/)).toBeTruthy();
    expect(screen.getByText(/Reports can include the observed provider/)).toBeTruthy();
    expect(screen.getByText(/do not include the provider credential/)).toBeTruthy();
  });

  it('uses the approved mailbox and avoids operations-gated claims', () => {
    const { container } = render(<PrivacyPage />);
    const text = container.textContent ?? '';

    expect(screen.getByRole('link', { name: 'support@metricguard.io' })).toHaveAttribute(
      'href',
      'mailto:support@metricguard.io',
    );
    expect(text).not.toContain(['security', 'metricguard.io'].join('@'));
    expect(text).not.toContain('14 days');
    expect(text).not.toContain(['Post', 'Hog'].join(''));
    expect(text).not.toMatch(/respond within \d+/i);
  });
});
