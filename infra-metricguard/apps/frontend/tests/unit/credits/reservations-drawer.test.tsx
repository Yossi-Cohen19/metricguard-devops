import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ReservationsDrawer } from '@/components/credits/reservations-drawer.client';

const FRESH = new Date(Date.now() - 5 * 60_000).toISOString();   // 5 min ago
const STALE = new Date(Date.now() - 20 * 60_000).toISOString();  // 20 min ago

const ROWS = [
  {
    id: 'resv_fresh',
    repo: 'orders-api',
    branch: 'main',
    credits: 1,
    created_at: FRESH,
    expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
    state: 'active' as const,
  },
  {
    id: 'resv_stuck',
    repo: 'payments-svc',
    branch: 'release/2026.05',
    credits: 1,
    created_at: STALE,
    expires_at: new Date(Date.now() - 5 * 60_000).toISOString(),
    state: 'active' as const,
  },
];

beforeEach(() => {
  global.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ released: true }) }) as never;
});

describe('ReservationsDrawer', () => {
  it('renders one row per reservation with repo/branch/credits', () => {
    render(<ReservationsDrawer initialRows={ROWS} demoMode={false} open onOpenChange={() => {}} />);
    expect(screen.getByText('orders-api')).toBeTruthy();
    expect(screen.getByText('payments-svc')).toBeTruthy();
  });

  it('Release-if-stuck button is DISABLED on fresh (<15min) reservations and ENABLED on stale (>=15min)', () => {
    render(<ReservationsDrawer initialRows={ROWS} demoMode={false} open onOpenChange={() => {}} />);
    const buttons = screen.getAllByRole('button', { name: /release/i });
    // first row = fresh => disabled; second = stale => enabled
    expect((buttons[0] as HTMLButtonElement).disabled).toBe(true);
    expect((buttons[1] as HTMLButtonElement).disabled).toBe(false);
  });

  it('clicking Release POSTs to /api/credits/reservations/[id]/release and removes the row optimistically', async () => {
    const user = userEvent.setup();
    render(<ReservationsDrawer initialRows={ROWS} demoMode={false} open onOpenChange={() => {}} />);
    const releaseBtn = screen.getAllByRole('button', { name: /release/i })[1];
    await user.click(releaseBtn);
    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        '/api/credits/reservations/resv_stuck/release',
        expect.objectContaining({ method: 'POST' }),
      );
    });
    expect(screen.queryByText('payments-svc')).toBeNull();
  });

  it('Demo Mode swaps repo + branch labels via anonymize.ts (no raw "orders-api" text in DOM)', () => {
    render(<ReservationsDrawer initialRows={ROWS} demoMode open onOpenChange={() => {}} />);
    expect(screen.queryByText('orders-api')).toBeNull();
    expect(screen.queryByText('payments-svc')).toBeNull();
    expect(screen.getByText(/repo-1/)).toBeTruthy();
  });
});
