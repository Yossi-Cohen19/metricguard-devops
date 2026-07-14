import { describe, it, expect } from 'vitest';
import { maskKey, maskKeyToken } from '@/lib/settings/mask-key';

// Plan 4 Phase 3 Inc 13 Task 13.4 (CRITICAL GAP-2) — fix the license-tier
// display bug. The previous format `<Label> key · ****<last4>` used ASCII
// asterisks and dropped the mg_ prefix. The new format keeps the literal
// `mg_` prefix (so the key still LOOKS like a real key on screen) and uses
// U+2022 bullets per Spec §8.2(b). The tier label is sourced from
// licenses.tier (DB column) and is decoupled from the raw key body (the
// Yossi-flagged "mg_basi*****" support-ticket bug).

describe('maskKey (Spec §8.2(b) + Inc 13 Task 13.4 — U+2022 bullets + mg_ prefix)', () => {
  const legacyBasicFixtureKey = 'mg_basic_fixturetoken_never_secret_3d4e';
  const creditsFixtureKey = 'mg_credits_fixturetoken_never_secret_wxyz';

  it('renders Enterprise label + mg_ prefix + U+2022 bullets + last-4 (the Yossi bug fix)', () => {
    // Raw key starts with mg_basic_ (Stripe legacy issuance) but
    // /api/v1/license/info already reports tier=enterprise.
    const out = maskKey(legacyBasicFixtureKey, 'enterprise');
    expect(out).toBe('Enterprise key · mg_••••3d4e');
    expect(out).not.toMatch(/basi/i);
    // Defensive: ensure we're using the U+2022 BULLET (•), not ASCII '*'.
    expect(out).toContain('•');
    expect(out).not.toContain('*');
  });
  it('renders Credits label for a mg_credits_* key', () => {
    expect(maskKey(creditsFixtureKey, 'credits')).toBe('Credits key · mg_••••wxyz');
  });
  it('renders No active license for a legacy mg_free_* key', () => {
    expect(maskKey('mg_free_fixturetoken_never_secret_pqrs', 'free')).toBe(
      'No active license key · mg_••••pqrs',
    );
  });
  it('renders Enterprise label even for an unknown-prefix raw key when tier=enterprise', () => {
    expect(maskKey('mg_legacyformat_fixturetoken_never_secret_wxyz', 'enterprise')).toBe(
      'Enterprise key · mg_••••wxyz',
    );
  });
  it('returns the no-key placeholder when raw is null (viewer payload)', () => {
    expect(maskKey(null, 'enterprise')).toBe('Enterprise key · ••••••••');
  });
  it('never leaks the literal token "basic" or "basi" in the rendered string', () => {
    const tiers = ['enterprise', 'credits', 'free', 'pro'] as const;
    for (const t of tiers) {
      expect(maskKey('mg_basic_fixturetoken_never_secret_1234', t)).not.toMatch(/basi/i);
    }
  });
});

describe('maskKeyToken (Inc 13 Task 13.4 — token-only form for CI snippets)', () => {
  // CI install snippets render an `export METRICGUARD_LICENSE_KEY=...` shell
  // line. Embedding the full "Enterprise key · mg_••••3d4e" display label
  // would corrupt the snippet's shell-pasteability. maskKeyToken() returns
  // just the masked token portion (`mg_••••<last4>`) which is the actual
  // string CIInstallSnippets's `replaceAll(maskedKey, rawKey)` swap targets.
  it('returns the mg_ prefix + bullets + last-4 form for a normal key', () => {
    expect(maskKeyToken('mg_basic_fixturetoken_never_secret_3d4e')).toBe('mg_••••3d4e');
  });
  it('returns the no-key placeholder for null', () => {
    expect(maskKeyToken(null)).toBe('mg_••••••••');
  });
  it('handles a too-short key gracefully (no slice underflow)', () => {
    // Keys shorter than 4 chars don't have a last-4 to expose, so we mask
    // the whole body.
    expect(maskKeyToken('mg_')).toBe('mg_••••');
    expect(maskKeyToken('ab')).toBe('mg_••••ab');
  });
});
