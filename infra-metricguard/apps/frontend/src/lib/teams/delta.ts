// Spec 2 §3.2 — Delta chip math + formatting. Used by Teams (per-row + KPI strip)
// and re-used by Credits (balance/runway). Renders as tabular-nums count-up via
// the shared <DeltaChip /> component (see Task 2).

export type DeltaDirection = 'up' | 'down' | 'flat';

export interface Delta {
  amount: number;
  direction: DeltaDirection;
  pct: number | null; // null when previous = 0 (undefined percentage)
}

export function computeDelta(current: number, previous: number): Delta {
  const amount = current - previous;
  const direction: DeltaDirection = amount > 0 ? 'up' : amount < 0 ? 'down' : 'flat';
  if (previous === 0) {
    return { amount, direction, pct: null };
  }
  return { amount, direction, pct: (current - previous) / previous };
}

function shortMoney(absAmount: number): string {
  if (absAmount >= 1000) return `$${(absAmount / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  // rank=57: lock to en-US so server (k8s pod LANG=C) and client (user
  // locale) format identically. Without this, a Spanish-locale client
  // renders "$123,45" while the SSR'd HTML had "$123.45" → hydration
  // mismatch on every team delta cell.
  return `$${absAmount.toLocaleString('en-US')}`;
}

export function formatDelta(d: Delta, kind: 'currency' | 'count'): string {
  if (d.direction === 'flat') return '· no change';
  const arrow = d.direction === 'up' ? '↑' : '↓';
  const abs = Math.abs(d.amount);
  if (kind === 'currency') return `${arrow} ${shortMoney(abs)} vs last period`;
  return `${arrow} ${abs} vs last period`;
}
