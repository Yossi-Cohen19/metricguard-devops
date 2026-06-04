// Spec §8.2(b): masked-display label is derived from `tier` (DB source of
// truth from /api/v1/license/info), NOT from a prefix-match on the raw key.
// Legacy Stripe-issued keys start with mg_basic_ literal but the org may
// already be Enterprise; trusting the prefix produced the 'mg_basi*****'
// support-ticket bug Yossi spotted.

export type Tier = 'enterprise' | 'pro' | 'credits' | 'free' | string;

const TIER_LABEL: Record<string, string> = {
  enterprise: 'Enterprise',
  pro: 'Pro',
  credits: 'Credits',
  free: 'Free',
};

function tierLabel(tier: Tier): string {
  return TIER_LABEL[tier] ?? 'License';
}

export function maskKey(raw: string | null, tier: Tier): string {
  const label = tierLabel(tier);
  if (!raw) return `${label} key · ••••••••`;
  const last4 = raw.length >= 4 ? raw.slice(-4) : raw;
  return `${label} key · ****${last4}`;
}
