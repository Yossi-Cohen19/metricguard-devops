import { describe, it, expect } from 'vitest';
import { createAnonymizer } from '@/lib/demo-mode/anonymize';

describe('createAnonymizer — Credits extensions', () => {
  it('scrubBranch replaces branch names with branch-N preserving stable mapping per-instance', () => {
    const a = createAnonymizer();
    expect(a.scrubBranch('main')).toBe('branch-1');
    expect(a.scrubBranch('feature/lcfl-fix')).toBe('branch-2');
    expect(a.scrubBranch('main')).toBe('branch-1'); // stable
  });

  it('scrubLedgerReference masks Stripe checkout session IDs (cs_live_..., cs_test_...) preserving prefix only', () => {
    const a = createAnonymizer();
    expect(a.scrubLedgerReference('cs_live_a1b2c3d4e5f6g7h8i9j0')).toMatch(/^cs_live_\*{4}[a-z0-9]{4}$/);
    expect(a.scrubLedgerReference('cs_test_xyz123abc456def789ghi0')).toMatch(/^cs_test_\*{4}[a-z0-9]{4}$/);
  });

  it('scrubLedgerReference replaces coupon codes (LAUNCH50, FRIENDS-OF-MG) with coupon-N', () => {
    const a = createAnonymizer();
    expect(a.scrubLedgerReference('LAUNCH50')).toBe('coupon-1');
    expect(a.scrubLedgerReference('FRIENDS-OF-MG')).toBe('coupon-2');
    expect(a.scrubLedgerReference('LAUNCH50')).toBe('coupon-1'); // stable
  });

  it('scrubLedgerReference replaces scan reservation IDs (resv_<uuid>) with reservation-N', () => {
    const a = createAnonymizer();
    expect(a.scrubLedgerReference('resv_550e8400-e29b-41d4-a716-446655440000')).toBe('reservation-1');
    expect(a.scrubLedgerReference('resv_6ba7b810-9dad-11d1-80b4-00c04fd430c8')).toBe('reservation-2');
  });

  it('scrubLedgerReference passes through unknown short strings verbatim (no false-positive scrub)', () => {
    const a = createAnonymizer();
    expect(a.scrubLedgerReference('—')).toBe('—');
    expect(a.scrubLedgerReference('')).toBe('');
  });

  it('SENTINEL: no raw Stripe session id leaks through after scrubLedgerReference', () => {
    const a = createAnonymizer();
    const raw = 'cs_live_a1b2c3d4e5f6g7h8i9j0';
    const scrubbed = a.scrubLedgerReference(raw);
    // The full id must NOT appear in the output
    expect(scrubbed.includes('a1b2c3d4e5f6g7h8i9j0')).toBe(false);
  });
});
