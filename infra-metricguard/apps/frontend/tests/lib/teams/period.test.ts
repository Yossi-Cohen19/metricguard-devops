import { describe, it, expect } from 'vitest';
import { parsePeriod, periodToWindowDays, PERIODS, type Period } from '@/lib/teams/period';

describe('parsePeriod', () => {
  it('returns default "month" when param missing or invalid', () => {
    expect(parsePeriod(null)).toBe('month');
    expect(parsePeriod(undefined)).toBe('month');
    expect(parsePeriod('foo')).toBe('month');
  });
  it('returns the param verbatim for valid periods', () => {
    for (const p of PERIODS) {
      expect(parsePeriod(p)).toBe(p);
    }
  });
});

describe('periodToWindowDays', () => {
  it('maps each period to its day window', () => {
    expect(periodToWindowDays('week')).toBe(7);
    expect(periodToWindowDays('month')).toBe(30);
    expect(periodToWindowDays('quarter')).toBe(90);
    expect(periodToWindowDays('all')).toBeNull();
  });
});

describe('PERIODS literal', () => {
  it('has the 4 expected values in fixed order', () => {
    expect(PERIODS).toEqual(['week', 'month', 'quarter', 'all'] satisfies Period[]);
  });
});
