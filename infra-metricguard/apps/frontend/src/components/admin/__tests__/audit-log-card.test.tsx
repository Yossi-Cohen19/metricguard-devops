import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';

import { AdminAuditLogCard } from '../audit-log-card';

describe('AdminAuditLogCard', () => {
  it('renders an explicit empty state when there are no audit entries', () => {
    render(<AdminAuditLogCard entries={[]} />);

    expect(screen.getByText('No admin actions recorded')).toBeTruthy();
    expect(screen.getByText(/Founder mutations will appear here/)).toBeTruthy();
  });

  it('renders a degraded state when the audit endpoint fails', () => {
    render(<AdminAuditLogCard entries={[]} loadError />);

    expect(screen.getByTestId('admin-state-error')).toBeTruthy();
    expect(screen.getByText('Audit log unavailable')).toBeTruthy();
  });
});
