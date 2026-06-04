// Spec 2 §5.2(c) — Period selector. URL-backed so managers can share a link
// to a specific week's view. Default 'month' matches today's leaderboard window.

export const PERIODS = ['week', 'month', 'quarter', 'all'] as const;
export type Period = (typeof PERIODS)[number];

export function parsePeriod(param: string | null | undefined): Period {
  if (!param) return 'month';
  return (PERIODS as readonly string[]).includes(param) ? (param as Period) : 'month';
}

export function periodToWindowDays(p: Period): number | null {
  switch (p) {
    case 'week':
      return 7;
    case 'month':
      return 30;
    case 'quarter':
      return 90;
    case 'all':
      return null;
  }
}

export function periodLabel(p: Period): string {
  return { week: 'This Week', month: 'This Month', quarter: 'This Quarter', all: 'All Time' }[p];
}

// Plan 4 Phase 2 Task 8.5 — boundary timestamp passed to
// /api/v1/findings/by-owner?at=<ISO> so the leaderboard can compare current
// vs previous period for the DeltaChip strip. One period back: week→-7d,
// month→-30d, quarter→-90d, all→-365d (the "all" window has no natural
// previous, so a year is used as a sensible long-tail comparison anchor).
const MS_PER_DAY = 24 * 60 * 60 * 1000;

export function periodPreviousBoundary(p: Period, now: Date = new Date()): Date {
  const days = p === 'all' ? 365 : (periodToWindowDays(p) ?? 365);
  return new Date(now.getTime() - days * MS_PER_DAY);
}
