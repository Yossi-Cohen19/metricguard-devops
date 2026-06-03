import { tierLabel } from '@/lib/license/tier';

export interface LicenseBadgeProps {
  /** Tier string as stored in licenses.tier (basic | enterprise | credits | pro | free). */
  tier: string | null | undefined;
  /**
   * Masked license key (e.g. mg_basi*****) — display-only. Optional: when omitted
   * the badge collapses to just the tier pill (for viewer-mode or no-key states).
   */
  maskedKey?: string;
}

/**
 * Renders the tier label alongside the masked key. The tier ALWAYS comes from
 * the DB column, never inferred from the key prefix — a mg_basic_* key linked
 * to an enterprise tier still shows "Enterprise" (Plan 4 Phase 1 Task 6.15 /
 * GAP 4).
 */
export function LicenseBadge({ tier, maskedKey }: LicenseBadgeProps) {
  return (
    <div
      data-testid="license-badge"
      className="inline-flex items-center gap-2 text-sm"
    >
      <span
        data-testid="license-badge-tier"
        className="rounded-md border border-[color:var(--mg-info)]/40 bg-[color:var(--mg-info)]/10 px-2 py-0.5 text-xs font-semibold tracking-wide text-[color:var(--mg-info)]"
      >
        {tierLabel(tier)}
      </span>
      {maskedKey && (
        <code className="font-mono text-xs text-muted-foreground">{maskedKey}</code>
      )}
    </div>
  );
}
