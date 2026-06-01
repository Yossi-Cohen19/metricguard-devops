// Pure runway estimator for the Credits page (Spec 2 §7.2(a), Risk #16).
// Hides under MIN_SAMPLE_30D to avoid noisy numbers on near-empty orgs.

export const MIN_SAMPLE_30D = 5;

export interface RunwayInput {
  availableCredits: number;
  scans30d: number;
}

export type RunwayResult =
  | { sufficient: false }
  | { sufficient: true; scansPerWeek: number; weeks: number; availableCredits: number; scans30d: number };

export function estimateRunway(input: RunwayInput): RunwayResult {
  if (input.scans30d < MIN_SAMPLE_30D) return { sufficient: false };
  const scansPerWeek = (input.scans30d * 7) / 30;
  const weeksRaw = scansPerWeek > 0 ? input.availableCredits / scansPerWeek : 0;
  const weeks = Math.max(0, Math.min(999, weeksRaw));
  return {
    sufficient: true,
    scansPerWeek,
    weeks,
    availableCredits: input.availableCredits,
    scans30d: input.scans30d,
  };
}

export function formatRunwayLabel(
  r: Extract<RunwayResult, { sufficient: true }>,
): string {
  if (r.weeks < 1) return `~${Math.round(r.availableCredits)} scans = <1 week at current pace`;
  const weeksInt = Math.round(r.weeks);
  return `~${Math.round(r.availableCredits)} scans = ${weeksInt} ${weeksInt === 1 ? 'week' : 'weeks'} at current pace`;
}
