// Spec §8.2(b) + Plan 4 Phase 3 Inc 13 Task 13.4 — masked license display.
//
// The visible tier label is derived from `tier` (DB source of truth from
// /api/v1/license/info), NOT from a prefix-match on the raw key body.
// Legacy Stripe-issued keys start with `mg_basic_` literal but the org may
// already be Enterprise; trusting the prefix produced the "mg_basi*****"
// support-ticket bug Yossi flagged.
//
// Format change (Inc 13 Task 13.4): swap ASCII `****` for U+2022 BULLETs
// and KEEP the literal `mg_` prefix so the displayed key still looks like
// a real key. Final form:
//
//   `<TierLabel> key · mg_••••<last4>`
//
// CI install snippets need the token-only form (`mg_••••<last4>`) so the
// shell snippet `export METRICGUARD_LICENSE_KEY=...` stays pasteable on
// copy — see maskKeyToken() below.

export type Tier = 'enterprise' | 'pro' | 'credits' | 'free' | 'basic' | string;

const TIER_LABEL: Record<string, string> = {
  enterprise: 'Enterprise',
  pro: 'Enterprise', // legacy alias
  credits: 'Credits',
  basic: 'Basic',
  free: 'Free',
};

function tierLabel(tier: Tier): string {
  return TIER_LABEL[tier] ?? 'License';
}

/**
 * Token-only mask: `mg_••••<last4>`.
 * Used by CIInstallSnippets so the shell `export METRICGUARD_LICENSE_KEY=…`
 * snippet stays a single pasteable identifier on display. CIInstallSnippets's
 * `replaceAll(maskedKey, rawKey)` swap targets THIS form.
 */
export function maskKeyToken(raw: string | null): string {
  if (!raw) return 'mg_••••••••';
  const last4 = raw.length >= 4 ? raw.slice(-4) : raw;
  // For keys < 4 chars we still mask consistently (no last-4 to expose).
  if (raw.length < 4) {
    return raw === 'mg_' ? 'mg_••••' : `mg_••••${last4}`;
  }
  return `mg_••••${last4}`;
}

/**
 * Full display label: `<TierLabel> key · mg_••••<last4>` (Spec §8.2(b)).
 * Used by LicenseBadge + LicenseKeyManager for the on-screen label.
 */
export function maskKey(raw: string | null, tier: Tier): string {
  const label = tierLabel(tier);
  if (!raw) return `${label} key · ••••••••`;
  return `${label} key · ${maskKeyToken(raw)}`;
}
