import { describe, it, expect } from 'vitest';
import { unifyLedger, toCsvLine, type LedgerInput } from '@/lib/credits/ledger';

const INPUT: LedgerInput = {
  purchases: [
    { credits: 25, amount_usd: 400, stripe_checkout_session: 'cs_live_a1b2c3d4e5f6g7h8i9j0', created_at: '2026-05-20T10:00:00Z' },
  ],
  coupons: [
    { code: 'LAUNCH50', credits: 5, redeemed_at: '2026-05-15T09:00:00Z' },
  ],
  reservations: [
    { id: 'resv_550e8400-e29b-41d4-a716-446655440000', repo: 'orders-api', branch: 'main', credits: 1, expires_at: '2026-05-30T11:00:00Z', created_at: '2026-05-30T10:45:00Z', state: 'expired' },
  ],
  balanceNow: 29,
};

describe('unifyLedger', () => {
  it('sorts rows by date DESC and computes balance_after via reverse scan', () => {
    const rows = unifyLedger(INPUT);
    expect(rows.map(r => r.type)).toEqual(['reservation', 'purchase', 'coupon']);
    // newest first => reservation expired => +1 refund delta
    expect(rows[0].balance_after).toBe(29);
  });

  it('assigns delta sign by type (purchase + coupon = positive; reservation = negative unless refunded)', () => {
    const rows = unifyLedger(INPUT);
    const purchase = rows.find(r => r.type === 'purchase')!;
    const coupon = rows.find(r => r.type === 'coupon')!;
    const reservation = rows.find(r => r.type === 'reservation')!;
    expect(purchase.delta).toBe(25);
    expect(coupon.delta).toBe(5);
    // expired reservation refunds => delta back to org wallet (+1)
    expect(reservation.delta).toBe(1);
  });

  it('reference field carries the raw provider id', () => {
    const rows = unifyLedger(INPUT);
    const purchase = rows.find(r => r.type === 'purchase')!;
    expect(purchase.reference).toBe('cs_live_a1b2c3d4e5f6g7h8i9j0');
    const coupon = rows.find(r => r.type === 'coupon')!;
    expect(coupon.reference).toBe('LAUNCH50');
  });
});

describe('toCsvLine', () => {
  it('emits CSV-safe RFC 4180 (quotes around commas, doubled quotes inside)', () => {
    const row = { date: '2026-05-20T10:00:00Z', type: 'purchase' as const, delta: 25, balance_after: 29, reference: 'cs_live_x', context: '"a, b"' };
    expect(toCsvLine(row)).toBe('2026-05-20T10:00:00Z,purchase,25,29,cs_live_x,"""a, b"""');
  });
});
