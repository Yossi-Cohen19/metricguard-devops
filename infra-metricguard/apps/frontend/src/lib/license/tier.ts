/**
 * License tier labels — the SINGLE source of truth for "what tier is this?"
 * display on the dashboard.
 *
 * The tier MUST always come from the `licenses.tier` DB column (surfaced via
 * `/api/proxy/billing/tier-check` and the server-rendered settings page),
 * never from string-matching the key prefix. A `mg_basic_*` key can legally
 * be linked to an `enterprise` tier (e.g. a customer upgraded without key
 * rotation); deriving the tier from the prefix shows the wrong label and
 * gates the wrong features.
 *
 * Closes Plan 4 Phase 1 Task 6.15 / GAP 4.
 */

export type Tier = 'basic' | 'enterprise' | 'credits' | 'pro' | 'free';

const LABELS: Record<Tier, string> = {
  basic: 'Credits',
  enterprise: 'Enterprise',
  // "pro" is a legacy alias still emitted by the older billing webhook path —
  // it means the same thing as "enterprise" for display purposes.
  pro: 'Enterprise',
  credits: 'Credits',
  free: 'No active license',
};

export function tierLabel(tier: string | null | undefined): string {
  if (!tier) return 'No active license';
  const normalized = tier.toLowerCase();
  if (normalized in LABELS) return LABELS[normalized as Tier];
  return 'No active license';
}

export function tierLabelForLicenseState(
  tier: string | null | undefined,
  active: boolean,
): string {
  return active ? tierLabel(tier) : 'No active license';
}

export function displayTierForLicense(
  tier: string | null | undefined,
  licenseProvisioned: boolean,
): Tier {
  const normalized = (tier ?? '').toLowerCase();
  if (!licenseProvisioned) return 'free';
  if (normalized === 'enterprise' || normalized === 'pro') return normalized;
  if (normalized === 'credits' || normalized === 'basic' || normalized === 'free') {
    return 'credits';
  }

  // There is no customer-facing free tier. `free` and `basic` can still appear
  // from legacy DB rows or stale Clerk metadata; once a MetricGuard license key
  // exists, render that org as Credits. Authorization continues to use API state.
  return 'credits';
}

export function isEnterpriseTier(tier: string | null | undefined): boolean {
  const normalized = (tier ?? '').toLowerCase();
  return normalized === 'enterprise' || normalized === 'pro';
}

export function isCreditsTier(tier: string | null | undefined): boolean {
  return (tier ?? '').toLowerCase() === 'credits';
}
