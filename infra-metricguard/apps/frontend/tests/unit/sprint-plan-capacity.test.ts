import { describe, it, expect } from 'vitest';
import {
  summariseSelection,
  capacityDensityBucket,
  isOverCapacity,
  type SprintCapacityFinding,
} from '@/lib/sprint-plan/capacity';

const FINDINGS: SprintCapacityFinding[] = [
  { id: 'a', estimated_monthly_cost: 400, estimated_fix_minutes: 5,  severity: 'critical' },
  { id: 'b', estimated_monthly_cost: 800, estimated_fix_minutes: 30, severity: 'high' },
  { id: 'c', estimated_monthly_cost: 100, estimated_fix_minutes: 240, severity: 'low' },
  { id: 'd', estimated_monthly_cost: 50,  estimated_fix_minutes: undefined, severity: 'info' },
];

describe('summariseSelection', () => {
  it('returns zeroes for an empty selection', () => {
    expect(summariseSelection(FINDINGS, new Set())).toEqual({
      count: 0,
      monthlyCost: 0,
      minutes: 0,
      criticalCount: 0,
    });
  });

  it('sums $/mo + minutes + critical count across selected IDs only', () => {
    expect(summariseSelection(FINDINGS, new Set(['a', 'b']))).toEqual({
      count: 2,
      monthlyCost: 1200,
      minutes: 35,
      criticalCount: 1,
    });
  });

  it('treats undefined estimated_fix_minutes as 0 minutes (panel shows ~?)', () => {
    expect(summariseSelection(FINDINGS, new Set(['d']))).toEqual({
      count: 1,
      monthlyCost: 50,
      minutes: 0,
      criticalCount: 0,
    });
  });

  it('ignores IDs in the selection set that are not in the findings list', () => {
    const summary = summariseSelection(FINDINGS, new Set(['a', 'ghost-id']));
    expect(summary.count).toBe(1);
    expect(summary.monthlyCost).toBe(400);
  });
});

describe('capacityDensityBucket', () => {
  it('returns 0 (empty fill) when selected minutes is 0', () => {
    expect(capacityDensityBucket(0, 480)).toBe(0);
  });

  it('returns 1..4 as fill ratio grows toward 1.0', () => {
    expect(capacityDensityBucket(60, 480)).toBe(1);   // 12.5%
    expect(capacityDensityBucket(180, 480)).toBe(2);  // 37.5%
    expect(capacityDensityBucket(300, 480)).toBe(3);  // 62.5%
    expect(capacityDensityBucket(420, 480)).toBe(4);  // 87.5%
  });

  it('returns 4 (still bucket-4 colour, NOT a new bucket) at exactly 100%', () => {
    expect(capacityDensityBucket(480, 480)).toBe(4);
  });

  it('returns 4 when over capacity (overflow uses --mg-danger, see isOverCapacity)', () => {
    expect(capacityDensityBucket(600, 480)).toBe(4);
  });

  it('returns 0 when capacityMinutes is 0 (divide-by-zero guard)', () => {
    expect(capacityDensityBucket(60, 0)).toBe(0);
  });
});

describe('isOverCapacity', () => {
  it('is false when selected minutes <= capacity', () => {
    expect(isOverCapacity(240, 480)).toBe(false);
    expect(isOverCapacity(480, 480)).toBe(false);
  });

  it('is true when selected minutes > capacity', () => {
    expect(isOverCapacity(481, 480)).toBe(true);
    expect(isOverCapacity(1000, 480)).toBe(true);
  });

  it('is false when capacityMinutes is 0 (no capacity set = nothing to overflow)', () => {
    expect(isOverCapacity(60, 0)).toBe(false);
  });
});
