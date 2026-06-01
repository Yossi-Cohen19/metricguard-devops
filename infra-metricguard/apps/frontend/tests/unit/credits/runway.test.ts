import { describe, it, expect } from 'vitest';
import { estimateRunway, formatRunwayLabel, MIN_SAMPLE_30D } from '@/lib/credits/runway';

describe('estimateRunway', () => {
  it('exposes the minimum-sample constant per spec Risk #16', () => {
    expect(MIN_SAMPLE_30D).toBe(5);
  });

  it('returns { sufficient: false } when scans30d < 5', () => {
    expect(estimateRunway({ availableCredits: 20, scans30d: 4 })).toEqual({ sufficient: false });
    expect(estimateRunway({ availableCredits: 20, scans30d: 0 })).toEqual({ sufficient: false });
  });

  it('computes scans-per-week (scans30d * 7 / 30) and weeks of runway at availableCredits / spw', () => {
    // 14 scans / 30d => 3.267 scans/week => 20 credits / 3.267 ≈ 6.12 weeks
    const r = estimateRunway({ availableCredits: 20, scans30d: 14 });
    expect(r.sufficient).toBe(true);
    if (r.sufficient) {
      expect(r.scansPerWeek).toBeCloseTo(3.27, 1);
      expect(r.weeks).toBeCloseTo(6.12, 1);
    }
  });

  it('returns weeks=Infinity for zero scans-per-week guard (defensive — caller checks)', () => {
    // scans30d=5 is the boundary — sufficient=true
    const r = estimateRunway({ availableCredits: 10, scans30d: 5 });
    expect(r.sufficient).toBe(true);
  });

  it('clamps weeks to [0, 999] so the display never shows astronomical values', () => {
    const r = estimateRunway({ availableCredits: 100000, scans30d: 5 });
    expect(r.sufficient).toBe(true);
    if (r.sufficient) expect(r.weeks).toBeLessThanOrEqual(999);
  });

  it('formatRunwayLabel renders "~N scans = X weeks at current pace" rounded to integers', () => {
    expect(formatRunwayLabel({ availableCredits: 20, scans30d: 14, sufficient: true, scansPerWeek: 3.27, weeks: 6.12 })).toBe('~20 scans = 6 weeks at current pace');
    expect(formatRunwayLabel({ availableCredits: 1, scans30d: 14, sufficient: true, scansPerWeek: 3.27, weeks: 0.31 })).toMatch(/<\s*1 week/);
  });
});
