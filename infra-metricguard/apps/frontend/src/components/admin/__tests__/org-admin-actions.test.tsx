import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { OrgAdminActions } from '../org-admin-actions.client';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

describe('OrgAdminActions modal accessibility', () => {
  it('focuses the reason field, closes on Escape, and restores trigger focus', async () => {
    const user = userEvent.setup();
    render(
      <OrgAdminActions
        orgId="org_test"
        active
        tier="credits"
        credits={4}
      />,
    );

    const trigger = screen.getByRole('button', { name: /adjust credits/i });
    await user.click(trigger);

    const dialog = screen.getByRole('dialog', { name: /adjust credits/i });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveAttribute('aria-describedby', 'org-action-description');
    expect(screen.getByLabelText(/Reason/)).toHaveFocus();

    await user.keyboard('{Escape}');

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(trigger).toHaveFocus();
  });

  it('keeps Tab navigation inside the open dialog', async () => {
    const user = userEvent.setup();
    render(
      <OrgAdminActions
        orgId="org_test"
        active
        tier="credits"
        credits={4}
      />,
    );

    await user.click(screen.getByRole('button', { name: /grant license/i }));
    await user.type(screen.getByLabelText(/Reason/), 'support ticket 42');

    await user.tab();
    expect(screen.getByRole('button', { name: /cancel/i })).toHaveFocus();

    await user.tab();
    expect(screen.getByRole('button', { name: /confirm/i })).toHaveFocus();

    await user.tab();
    expect(screen.getByLabelText('Tier')).toHaveFocus();
  });
});
