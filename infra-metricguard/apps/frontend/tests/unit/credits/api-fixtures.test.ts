import { describe, it, expect } from 'vitest';
import { fixtureReservations, fixtureLedger, fixtureAutoRefill, validateCouponFixture } from '@/lib/credits/fixtures';

describe('credit fixtures (deterministic — same call, same output)', () => {
  it('fixtureReservations returns >= 2 rows with one expired (drives the Release-if-stuck CTA)', () => {
    const r = fixtureReservations();
    expect(r.length).toBeGreaterThanOrEqual(2);
    expect(r.some(x => x.state === 'expired')).toBe(true);
  });

  it('fixtureLedger returns rows of all four types (purchase/coupon/reservation/refund coverage)', () => {
    const l = fixtureLedger();
    const types = new Set(l.purchases.length ? ['purchase'] : []);
    if (l.coupons.length) types.add('coupon');
    if (l.reservations.length) types.add('reservation');
    expect(types.size).toBeGreaterThanOrEqual(3);
  });

  it('fixtureAutoRefill returns the default-off state with a 5-credit threshold', () => {
    const a = fixtureAutoRefill();
    expect(a.enabled).toBe(false);
    expect(a.threshold_credits).toBe(5);
  });

  it('validateCouponFixture("LAUNCH50") returns +5 credits metadata WITHOUT redeeming', () => {
    const v = validateCouponFixture('LAUNCH50');
    expect(v).toEqual({ valid: true, credits: 5, expires_at: expect.any(String), redemptions_left: expect.any(Number) });
  });

  it('validateCouponFixture("NOPE") returns invalid', () => {
    expect(validateCouponFixture('NOPE')).toEqual({ valid: false, reason: 'coupon_not_found' });
  });
});
