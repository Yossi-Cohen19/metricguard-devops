import { describe, it, expect } from 'vitest';
import { computeDelta, formatDelta } from '@/lib/teams/delta';

describe('computeDelta', () => {
  it('returns positive when current > previous', () => {
    expect(computeDelta(1500, 1000)).toEqual({ amount: 500, direction: 'up', pct: 0.5 });
  });
  it('returns negative when current < previous', () => {
    expect(computeDelta(800, 1000)).toEqual({ amount: -200, direction: 'down', pct: -0.2 });
  });
  it('returns zero direction when equal', () => {
    expect(computeDelta(100, 100)).toEqual({ amount: 0, direction: 'flat', pct: 0 });
  });
  it('handles previous=0 by reporting null pct and direction up if current>0', () => {
    expect(computeDelta(500, 0)).toEqual({ amount: 500, direction: 'up', pct: null });
    expect(computeDelta(0, 0)).toEqual({ amount: 0, direction: 'flat', pct: null });
  });
});

describe('formatDelta', () => {
  it('formats dollars with k suffix for >=1000', () => {
    expect(formatDelta({ amount: 1200, direction: 'up', pct: 0.5 }, 'currency')).toBe('↑ $1.2k vs last period');
    expect(formatDelta({ amount: -800, direction: 'down', pct: -0.2 }, 'currency')).toBe('↓ $800 vs last period');
  });
  it('formats counts plainly', () => {
    expect(formatDelta({ amount: 4, direction: 'up', pct: 1 }, 'count')).toBe('↑ 4 vs last period');
    expect(formatDelta({ amount: 0, direction: 'flat', pct: 0 }, 'count')).toBe('· no change');
  });
});
