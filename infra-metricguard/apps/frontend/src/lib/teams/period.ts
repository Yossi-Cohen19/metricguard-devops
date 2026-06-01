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
