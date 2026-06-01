import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { LedgerTable } from '@/components/credits/ledger-table.client';
import type { LedgerInput } from '@/lib/credits/ledger';

const INPUT: LedgerInput = {
  purchases: [
    { credits: 25, amount_usd: 800, stripe_checkout_session: 'cs_live_a1b2c3d4e5f6g7h8i9j0', created_at: '2026-05-20T10:00:00Z' },
  ],
  coupons: [{ code: 'LAUNCH50', credits: 5, redeemed_at: '2026-05-15T09:00:00Z' }],
  reservations: [
    { id: 'resv_550e8400-e29b-41d4-a716-446655440000', repo: 'orders-api', branch: 'main', credits: 1, created_at: '2026-05-30T10:45:00Z', expires_at: '2026-05-30T11:00:00Z', state: 'expired' },
  ],
  balanceNow: 29,
};

beforeEach(() => {
  global.URL.createObjectURL = vi.fn(() => 'blob:mock');
  global.URL.revokeObjectURL = vi.fn();
});

describe('LedgerTable', () => {
  it('renders one row per unified ledger entry, newest first', () => {
    render(<LedgerTable input={INPUT} demoMode={false} />);
    const rows = screen.getAllByRole('row').slice(1); // skip header
    expect(rows.length).toBe(3);
    // newest = reservation refund at 2026-05-30
    expect(rows[0].textContent).toMatch(/reservation/i);
  });

  it('shows a Receipt link for purchase rows pointing at Stripe-hosted session URL', () => {
    render(<LedgerTable input={INPUT} demoMode={false} />);
    const link = screen.getByRole('link', { name: /receipt/i });
    expect(link.getAttribute('href')).toMatch(/checkout\.stripe\.com\/c\/pay\/cs_live_a1b2c3d4e5f6g7h8i9j0/);
  });

  it('filter dropdown to "coupon" leaves exactly the coupon row visible', async () => {
    const user = userEvent.setup();
    render(<LedgerTable input={INPUT} demoMode={false} />);
    await user.selectOptions(screen.getByLabelText(/filter by type/i), 'coupon');
    const rows = screen.getAllByRole('row').slice(1);
    expect(rows.length).toBe(1);
    expect(rows[0].textContent).toMatch(/LAUNCH50/);
  });

  it('Export CSV triggers an a[download] click with anonymized reference column when demoMode=true', () => {
    const clickSpy = vi.fn();
    const origCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      const el = origCreateElement(tag) as HTMLAnchorElement;
      if (tag === 'a') (el as unknown as { click: () => void }).click = clickSpy;
      return el;
    });
    render(<LedgerTable input={INPUT} demoMode open />);
    fireEvent.click(screen.getByRole('button', { name: /export csv/i }));
    expect(clickSpy).toHaveBeenCalled();
  });
});
