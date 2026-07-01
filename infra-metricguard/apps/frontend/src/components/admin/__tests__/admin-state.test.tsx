import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';

import { AdminState } from '../admin-state';

describe('AdminState', () => {
  it('renders an empty state with stable copy and test id', () => {
    render(
      <AdminState title="No organisations yet">
        Customer orgs will appear here after provisioning.
      </AdminState>,
    );

    expect(screen.getByTestId('admin-state-empty')).toBeTruthy();
    expect(screen.getByText('No organisations yet')).toBeTruthy();
    expect(screen.getByText(/after provisioning/)).toBeTruthy();
  });

  it('renders a degraded API state with warning styling', () => {
    render(
      <AdminState title="Webhook activity unavailable" tone="error">
        Recent Stripe webhook deliveries could not be loaded.
      </AdminState>,
    );

    const state = screen.getByTestId('admin-state-error');
    expect(state.className).toMatch(/border-warning/);
    expect(screen.getByText('Webhook activity unavailable')).toBeTruthy();
  });
});
