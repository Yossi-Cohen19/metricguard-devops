import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { LedgerTable } from '@/components/credits/ledger-table.client';
import type { LedgerInput } from '@/lib/credits/ledger';

const INPUT: LedgerInput = {
  purchases: [{ credits: 25, amount_usd: 800, stripe_checkout_session: 'cs_live_AAA', created_at: '2026-05-20T10:00:00Z' }],
  coupons: [{ code: 'LAUNCH50', credits: 5, redeemed_at: '2026-05-15T09:00:00Z' }],
  reservations: [{ id: 'resv_BBB', repo: 'orders-api', branch: 'main', credits: 1, created_at: '2026-05-30T10:45:00Z', expires_at: '2026-05-30T11:00:00Z', state: 'expired' }],
  balanceNow: 29,
};

describe('LedgerTable — TanStack (Plan 4 Inc 10 Task 3)', () => {
  it('renders newest-first by default', () => {
    render(<LedgerTable input={INPUT} demoMode={false} />);
    const rows = screen.getAllByTestId('ledger-row');
    expect(rows[0].textContent).toMatch(/orders-api/);
  });
  it('clicking Date header toggles to oldest-first', async () => {
    const user = userEvent.setup();
    render(<LedgerTable input={INPUT} demoMode={false} />);
    await user.click(screen.getByRole('button', { name: /date/i }));
    const rows = screen.getAllByTestId('ledger-row');
    expect(rows[0].textContent).toMatch(/LAUNCH50/);
  });
  it('typing in the Reference column filter narrows visible rows', async () => {
    const user = userEvent.setup();
    render(<LedgerTable input={INPUT} demoMode={false} />);
    const input = screen.getByPlaceholderText(/filter reference/i);
    await user.type(input, 'LAUNCH');
    const rows = screen.getAllByTestId('ledger-row');
    expect(rows).toHaveLength(1);
    expect(rows[0].textContent).toMatch(/LAUNCH50/);
  });
  it('Export CSV button stays present', () => {
    render(<LedgerTable input={INPUT} demoMode={false} />);
    expect(screen.getByRole('button', { name: /export csv/i })).toBeTruthy();
  });
});
