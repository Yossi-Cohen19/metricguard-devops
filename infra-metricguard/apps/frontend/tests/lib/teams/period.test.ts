import { describe, it, expect } from 'vitest';
import { parsePeriod, periodToWindowDays, periodPreviousBoundary, PERIODS, type Period } from '@/lib/teams/period';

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

describe('periodPreviousBoundary', () => {
  // Plan 4 Phase 2 Task 8.5 — computes the snapshot timestamp passed to
  // /api/v1/findings/by-owner?at=… so the leaderboard's DeltaChip strip
  // can compare current vs previous period (one period back per the
  // task body: 7d→-7d, 30d→-30d, 90d→-90d, all→-365d).
  const NOW = new Date('2026-05-15T12:00:00.000Z');

  it('week → now - 7 days', () => {
    const got = periodPreviousBoundary('week', NOW);
    expect(got.toISOString()).toBe(new Date('2026-05-08T12:00:00.000Z').toISOString());
  });

  it('month → now - 30 days', () => {
    const got = periodPreviousBoundary('month', NOW);
    expect(got.toISOString()).toBe(new Date('2026-04-15T12:00:00.000Z').toISOString());
  });

  it('quarter → now - 90 days', () => {
    const got = periodPreviousBoundary('quarter', NOW);
    expect(got.toISOString()).toBe(new Date('2026-02-14T12:00:00.000Z').toISOString());
  });

  it('all → now - 365 days', () => {
    const got = periodPreviousBoundary('all', NOW);
    expect(got.toISOString()).toBe(new Date('2025-05-15T12:00:00.000Z').toISOString());
  });

  it('defaults `now` to current time (smoke check, no flake-prone equality)', () => {
    const before = Date.now();
    const got = periodPreviousBoundary('week');
    const after = Date.now();
    // result is roughly `now - 7d`; assert within the 7d ± a few ms window.
    const expectedLow = before - 7 * 24 * 60 * 60 * 1000 - 1000;
    const expectedHigh = after - 7 * 24 * 60 * 60 * 1000 + 1000;
    expect(got.getTime()).toBeGreaterThanOrEqual(expectedLow);
    expect(got.getTime()).toBeLessThanOrEqual(expectedHigh);
  });
});
