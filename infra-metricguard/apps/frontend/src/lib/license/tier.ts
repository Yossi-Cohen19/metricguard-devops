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
  basic: 'Basic',
  enterprise: 'Enterprise',
  // "pro" is a legacy alias still emitted by the older billing webhook path —
  // it means the same thing as "enterprise" for display purposes.
  pro: 'Enterprise',
  credits: 'Pay-as-you-Go Credits',
  free: 'Free',
};

export function tierLabel(tier: string | null | undefined): string {
  if (!tier) return 'Free';
  const normalized = tier.toLowerCase();
  if (normalized in LABELS) return LABELS[normalized as Tier];
  return 'Free';
}
