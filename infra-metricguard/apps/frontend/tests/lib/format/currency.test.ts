// Plan 4 Phase 3 Inc 5 Task 5.5 (GAP 12) — canonical currency formatter for the
// marketing surface. Every visible USD literal on landing / pricing / faq /
// docs flows through `formatCurrency`. CI grep in
// `scripts/ci/check-currency-literals.sh` enforces it.
import { describe, it, expect } from 'vitest';
import { formatCurrency } from '@/lib/format/currency';

describe('formatCurrency', () => {
  it.each([
    [47000, '$47,000'],
    [47283, '$47,283'],
    [800, '$800'],
    [999, '$999'],
    [1_400_000, '$1,400,000'],
    [0, '$0'],
  ])('formats %i as %s (whole)', (n, expected) => {
    expect(formatCurrency(n)).toBe(expected);
  });

  it('withCents preserves two decimals (rounds half-to-even per Intl spec)', () => {
    expect(formatCurrency(0.006, { withCents: true })).toBe('$0.01');
    expect(formatCurrency(47000.5, { withCents: true })).toBe('$47,000.50');
  });

  it('handles negative values with leading minus', () => {
    expect(formatCurrency(-1234)).toBe('-$1,234');
  });
});
