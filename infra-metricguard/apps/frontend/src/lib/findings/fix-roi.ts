import type { FindingSummary } from '@/lib/api';
import { costIsStated } from '@/lib/findings/cost-state';

/**
 * Per-bucket median fix-minutes used as the floor when a finding has no
 * estimated_fix_minutes. Sourced from spec §4.2(a) and Risks §2: raw
 * `max(minutes, 5)` lets every TRIVIAL null-minute row dominate the Top
 * of Backlog rail, so we use the bucket median instead.
 */
export const FIX_EFFORT_BUCKET_MEDIAN_MIN = {
  TRIVIAL: 5,
  SIMPLE: 15,
  MODERATE: 60,
  COMPLEX: 240,
} as const;

export type FixEffortBucket = keyof typeof FIX_EFFORT_BUCKET_MEDIAN_MIN;

/**
 * Fix-ROI in $/min: estimated_monthly_cost ÷ max(estimated_fix_minutes, bucket_floor).
 * Used as the default sort key on the Findings list (replacing
 * estimated_monthly_cost desc) and to rank the Top of Backlog rail.
 * Pure function — easy to memoize on the client and reuse server-side.
 */
export function fixRoi(f: Pick<FindingSummary, 'estimated_monthly_cost' | 'cost_withheld' | 'estimated_fix_minutes' | 'fix_effort'>): number {
  if (!costIsStated(f)) return 0;
  const cost = f.estimated_monthly_cost ?? 0;
  if (cost <= 0) return 0;

  const raw = f.estimated_fix_minutes;
  if (typeof raw === 'number') {
    // Floor sub-5-minute estimates at 5 so a TRIVIAL row with minutes=0
    // doesn't dominate the rail via divide-by-zero / divide-by-tiny.
    return cost / Math.max(raw, 5);
  }

  // No minutes — fall back to bucket median, defaulting to MODERATE so a
  // never-classified finding ranks like a typical hour-long fix.
  const bucket = (f.fix_effort?.toUpperCase() as FixEffortBucket | undefined) ?? 'MODERATE';
  const floor = FIX_EFFORT_BUCKET_MEDIAN_MIN[bucket] ?? FIX_EFFORT_BUCKET_MEDIAN_MIN.MODERATE;
  return cost / Math.max(floor, 5);
}

/**
 * Sort comparator — desc by fixRoi, stable tiebreak on estimated_monthly_cost desc.
 */
export function compareByFixRoiDesc(a: FindingSummary, b: FindingSummary): number {
  const aStated = costIsStated(a);
  const bStated = costIsStated(b);
  if (aStated !== bStated) return bStated ? 1 : -1;
  if (!aStated) return a.id.localeCompare(b.id);
  const ar = fixRoi(a);
  const br = fixRoi(b);
  if (br !== ar) return br - ar;
  return (b.estimated_monthly_cost ?? 0) - (a.estimated_monthly_cost ?? 0);
}
