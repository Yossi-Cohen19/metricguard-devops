/**
 * Sprint Plan capacity persistence — Spec 2 §4.2(f).
 *
 * v1: localStorage only, per-browser. v2 promotes to teams.sprint_capacity_hours
 * via a SaaS migration (explicitly out of scope per Spec §Non-scope).
 *
 * Safe to import from RSC (every function guards `typeof window`).
 */

export const DEFAULT_CAPACITY_HOURS = 8; // one engineer-day
export const MIN_CAPACITY_HOURS = 0.5; // 30 min — smallest useful planning unit
export const MAX_CAPACITY_HOURS = 80; // 2 weeks — anything larger is not a sprint
export const STORAGE_KEY = 'metricguard.sprintCapacityHours.v1';

function clamp(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_CAPACITY_HOURS;
  return Math.min(MAX_CAPACITY_HOURS, Math.max(MIN_CAPACITY_HOURS, value));
}

export function readCapacityHours(): number {
  if (typeof window === 'undefined') return DEFAULT_CAPACITY_HOURS;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === null) return DEFAULT_CAPACITY_HOURS;
    const parsed = Number.parseFloat(raw);
    if (!Number.isFinite(parsed)) return DEFAULT_CAPACITY_HOURS;
    return clamp(parsed);
  } catch {
    return DEFAULT_CAPACITY_HOURS;
  }
}

export function writeCapacityHours(hours: number): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, String(clamp(hours)));
  } catch {
    // QuotaExceededError or SecurityError (Safari private mode) — silently drop.
  }
}
