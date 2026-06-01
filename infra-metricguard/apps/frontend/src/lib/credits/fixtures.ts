import type { LedgerInput, LedgerReservation } from './ledger';

export function fixtureReservations(): LedgerReservation[] {
  return [
    { id: 'resv_550e8400-e29b-41d4-a716-446655440000', repo: 'orders-api', branch: 'main', credits: 1, created_at: '2026-05-30T10:45:00Z', expires_at: '2026-05-30T11:00:00Z', state: 'expired' },
    { id: 'resv_6ba7b810-9dad-11d1-80b4-00c04fd430c8', repo: 'payments-svc', branch: 'release/2026.05', credits: 1, created_at: '2026-05-31T08:30:00Z', expires_at: '2026-05-31T08:45:00Z', state: 'active' },
  ];
}

export function fixtureLedger(): LedgerInput {
  return {
    purchases: [
      { credits: 25, amount_usd: 800, stripe_checkout_session: 'cs_live_a1b2c3d4e5f6g7h8i9j0', created_at: '2026-05-20T10:00:00Z' },
      { credits: 5,  amount_usd: 200, stripe_checkout_session: 'cs_live_z9y8x7w6v5u4t3s2r1q0', created_at: '2026-04-12T14:22:00Z' },
    ],
    coupons: [
      { code: 'LAUNCH50', credits: 5, redeemed_at: '2026-05-15T09:00:00Z' },
    ],
    reservations: fixtureReservations(),
    balanceNow: 29,
  };
}

export interface AutoRefillState {
  enabled: boolean;
  threshold_credits: number;
  payment_method_last4: string | null;
}

export function fixtureAutoRefill(): AutoRefillState {
  return { enabled: false, threshold_credits: 5, payment_method_last4: null };
}

export interface CouponValidationOk {
  valid: true;
  credits: number;
  expires_at: string;
  redemptions_left: number;
}
export interface CouponValidationFail {
  valid: false;
  reason: 'coupon_not_found' | 'coupon_expired' | 'already_redeemed' | 'coupon_limit_reached';
}
export type CouponValidation = CouponValidationOk | CouponValidationFail;

export function validateCouponFixture(code: string): CouponValidation {
  const upper = code.trim().toUpperCase();
  if (upper === 'LAUNCH50') return { valid: true, credits: 5, expires_at: '2026-06-30T23:59:59Z', redemptions_left: 12 };
  if (upper === 'FRIENDS-OF-MG') return { valid: true, credits: 10, expires_at: '2026-12-31T23:59:59Z', redemptions_left: 47 };
  if (upper === 'EXPIRED25') return { valid: false, reason: 'coupon_expired' };
  return { valid: false, reason: 'coupon_not_found' };
}
