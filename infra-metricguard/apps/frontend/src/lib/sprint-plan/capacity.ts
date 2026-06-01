/**
 * Sprint Plan capacity math — Spec 2 §4.2(f).
 *
 * PURE module. No React, no DOM, no localStorage. Used by:
 *   - components/findings/sprint-capacity-panel.client.tsx (Task 3) — live roll-up
 *   - components/dashboard/sprint-plan.tsx (Task 4) — per-row severity-density fill
 *
 * Density buckets map onto Spec 1 §6.4's --severity-density-1..5 palette
 * (CSS vars published by Plan 1 Increment 1 Task 1.6). Bucket 5 (deep crimson)
 * is RESERVED for true overflow (>100%); the 0..100% range fills 0..4.
 */

export interface SprintCapacityFinding {
  id: string;
  estimated_monthly_cost: number;
  estimated_fix_minutes: number | undefined;
  severity: string;
}

export interface SprintSelectionSummary {
  count: number;
  monthlyCost: number;
  minutes: number;
  criticalCount: number;
}

export function summariseSelection(
  findings: ReadonlyArray<SprintCapacityFinding>,
  selected: ReadonlySet<string>,
): SprintSelectionSummary {
  let count = 0;
  let monthlyCost = 0;
  let minutes = 0;
  let criticalCount = 0;
  for (const f of findings) {
    if (!selected.has(f.id)) continue;
    count += 1;
    monthlyCost += f.estimated_monthly_cost;
    minutes += f.estimated_fix_minutes ?? 0;
    if (f.severity === 'critical') criticalCount += 1;
  }
  return { count, monthlyCost, minutes, criticalCount };
}

export type CapacityDensityBucket = 0 | 1 | 2 | 3 | 4;

export function capacityDensityBucket(
  selectedMinutes: number,
  capacityMinutes: number,
): CapacityDensityBucket {
  if (capacityMinutes <= 0) return 0;
  if (selectedMinutes <= 0) return 0;
  const ratio = selectedMinutes / capacityMinutes;
  if (ratio >= 0.75) return 4;
  if (ratio >= 0.5) return 3;
  if (ratio >= 0.25) return 2;
  return 1;
}

export function isOverCapacity(
  selectedMinutes: number,
  capacityMinutes: number,
): boolean {
  if (capacityMinutes <= 0) return false;
  return selectedMinutes > capacityMinutes;
}
