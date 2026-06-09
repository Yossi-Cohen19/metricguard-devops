// Spec 3 §4.4 — pure ROI heuristic. Sales+Eng signed off on the 18% coefficient
// and the services*250 ceiling. Any change to either constant requires a fresh
// sign-off — see Risks #3 in 2026-05-31-marketing-site-redesign-design.md.
//
// 2026-06-09 — `teamSize` removed from RoiSnapshotInput. The formula always
// only read `currentSpendUSD` and `services`; surfacing a team-size slider
// that did not affect the output broke the calculator's honesty contract
// (caption: "Estimate based on current spend and service count.").

export const ROI_SAVINGS_COEFFICIENT = 0.18;
export const ROI_PER_SERVICE_CEILING_USD = 250;

export interface RoiSnapshotInput {
  currentSpendUSD: number;
  services: number;
}

export const ROI_SNAPSHOT_LIMITS = {
  currentSpendUSD: { min: 0, max: 250_000, step: 500 },
  services: { min: 1, max: 500, step: 1 },
} as const;

export const ROI_SNAPSHOT_DEFAULTS: RoiSnapshotInput = {
  currentSpendUSD: 20_000,
  services: 40,
};

function clampNonNegative(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return value;
}

export function estimateMonthlySavings(input: RoiSnapshotInput): number {
  const spend = clampNonNegative(input.currentSpendUSD);
  const services = clampNonNegative(input.services);
  const coefficientSavings = spend * ROI_SAVINGS_COEFFICIENT;
  const ceiling = services * ROI_PER_SERVICE_CEILING_USD;
  const raw = Math.min(coefficientSavings, ceiling);
  return Math.max(0, Math.floor(raw));
}
