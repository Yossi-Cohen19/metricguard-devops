import { describe, it, expect } from 'vitest';
import { fixRoi, FIX_EFFORT_BUCKET_MEDIAN_MIN } from '@/lib/findings/fix-roi';
import type { FindingSummary } from '@/lib/api';

function f(partial: Partial<FindingSummary>): FindingSummary {
  return {
    id: 'x', rule_id: 'MG-GO-001', severity: 'high', message: '',
    repository: 'r', file_path: 'f', confidence: 0.9,
    estimated_monthly_cost: 0, cost_withheld: false, status: 'open', owner: '',
    fingerprint: 'fp', category: '', created_at: '2026-05-01',
    ...partial,
  };
}

describe('fixRoi', () => {
  it('returns $/min as cost divided by estimated_fix_minutes when both present', () => {
    expect(fixRoi(f({ estimated_monthly_cost: 1200, estimated_fix_minutes: 60 }))).toBe(20);
  });

  it('uses TRIVIAL bucket median (5 min) when fix_effort=TRIVIAL and minutes absent', () => {
    expect(FIX_EFFORT_BUCKET_MEDIAN_MIN.TRIVIAL).toBe(5);
    expect(fixRoi(f({ estimated_monthly_cost: 400, fix_effort: 'TRIVIAL' }))).toBe(80);
  });

  it('uses SIMPLE bucket median (15 min)', () => {
    expect(FIX_EFFORT_BUCKET_MEDIAN_MIN.SIMPLE).toBe(15);
    expect(fixRoi(f({ estimated_monthly_cost: 1500, fix_effort: 'SIMPLE' }))).toBe(100);
  });

  it('uses MODERATE bucket median (60 min)', () => {
    expect(FIX_EFFORT_BUCKET_MEDIAN_MIN.MODERATE).toBe(60);
    expect(fixRoi(f({ estimated_monthly_cost: 1200, fix_effort: 'MODERATE' }))).toBe(20);
  });

  it('uses COMPLEX bucket median (240 min)', () => {
    expect(FIX_EFFORT_BUCKET_MEDIAN_MIN.COMPLEX).toBe(240);
    expect(fixRoi(f({ estimated_monthly_cost: 1200, fix_effort: 'COMPLEX' }))).toBe(5);
  });

  it('defaults to MODERATE bucket (60 min) when neither minutes nor effort is set', () => {
    expect(fixRoi(f({ estimated_monthly_cost: 600 }))).toBe(10);
  });

  it('floors raw minutes < 5 to 5 to prevent divide-by-zero domination', () => {
    expect(fixRoi(f({ estimated_monthly_cost: 100, estimated_fix_minutes: 0 }))).toBe(20);
    expect(fixRoi(f({ estimated_monthly_cost: 100, estimated_fix_minutes: 2 }))).toBe(20);
  });

  it('returns 0 for zero-cost findings (never ranks above a real fix)', () => {
    expect(fixRoi(f({ estimated_monthly_cost: 0, estimated_fix_minutes: 60 }))).toBe(0);
  });

  it('returns 0 for a stale positive value when the estimate is unavailable', () => {
    expect(fixRoi(f({ estimated_monthly_cost: 9999, cost_withheld: true }))).toBe(0);
  });
});
