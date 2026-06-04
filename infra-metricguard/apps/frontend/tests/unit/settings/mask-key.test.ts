import { describe, it, expect } from 'vitest';
import { maskKey } from '@/lib/settings/mask-key';

describe('maskKey (tier-derived label per Spec §8.2(b))', () => {
  it('renders Enterprise label for legacy mg_basic_* key when tier=enterprise (the Yossi bug)', () => {
    // The literal raw key starts with mg_basic_ (Stripe legacy issuance) but
    // the DB column /api/v1/license/info already says tier=enterprise.
    const out = maskKey('mg_basic_5f8a2c1d9e7b3a4f6c8d9e0a1b2c3d4e', 'enterprise');
    expect(out).toBe('Enterprise key · ****3d4e');
    expect(out).not.toMatch(/basi/i);
  });
  it('renders Credits label for a mg_credits_* key', () => {
    expect(maskKey('mg_credits_AAAAAAAAAAAAAAAAAAAAAAAAwxyz', 'credits')).toBe('Credits key · ****wxyz');
  });
  it('renders Free label for a mg_free_* key', () => {
    expect(maskKey('mg_free_QQQQQQQQQQQQQQQQQQQQQQQQQQpqrs', 'free')).toBe('Free key · ****pqrs');
  });
  it('renders Enterprise label even for an unknown-prefix raw key when tier=enterprise', () => {
    expect(maskKey('mg_legacyformat_ZZ1122334455wxyz', 'enterprise')).toBe('Enterprise key · ****wxyz');
  });
  it('returns a placeholder for a null raw key (viewer payload)', () => {
    expect(maskKey(null, 'enterprise')).toBe('Enterprise key · ••••••••');
  });
  it('never leaks the literal token "basic" or "basi" in the rendered string', () => {
    const tiers = ['enterprise', 'credits', 'free', 'pro'] as const;
    for (const t of tiers) {
      expect(maskKey('mg_basic_aaaaaaaaaaaaaaaaaaaaaaaa1234', t)).not.toMatch(/basi/i);
    }
  });
});
