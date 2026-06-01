import { describe, it, expect } from 'vitest';
import {
  fixturePolicyResultsWithDrift,
  fixturePolicyResultsNoDrift,
  fixturePolicyResultsEmpty,
} from '@/lib/policies/fixtures';
import type { PolicyResult, PolicyViolation } from '@/lib/policies/types';

describe('lib/policies/fixtures — Plan 2 Inc 4 Task 4.1', () => {
  it('drift fixture exposes at least one PolicyResult with a violations array and policy_body', () => {
    expect(Array.isArray(fixturePolicyResultsWithDrift)).toBe(true);
    expect(fixturePolicyResultsWithDrift.length).toBeGreaterThan(0);
    const first: PolicyResult = fixturePolicyResultsWithDrift[0];
    expect(Array.isArray(first.violations)).toBe(true);
    expect(typeof first.policy_body === 'string' || first.policy_body === undefined).toBe(true);
  });

  it('drift fixture has at least one failing result with at least one violation', () => {
    const failing = fixturePolicyResultsWithDrift.filter((r) => !r.passed);
    expect(failing.length).toBeGreaterThan(0);
    const violations: PolicyViolation[] = failing[0].violations;
    expect(violations.length).toBeGreaterThan(0);
    const v = violations[0];
    expect(typeof v.rule).toBe('string');
    expect(typeof v.message).toBe('string');
  });

  it('drift fixture surfaces at least one violation carrying finding_ids (drilldown scaffold)', () => {
    const allViolations = fixturePolicyResultsWithDrift.flatMap((r) => r.violations);
    const withIds = allViolations.filter(
      (v) => Array.isArray(v.finding_ids) && v.finding_ids.length > 0,
    );
    expect(withIds.length).toBeGreaterThan(0);
  });

  it('no-drift fixture has every result passing with zero violations', () => {
    expect(fixturePolicyResultsNoDrift.length).toBeGreaterThan(0);
    for (const r of fixturePolicyResultsNoDrift) {
      expect(r.passed).toBe(true);
      expect(r.violations.length).toBe(0);
    }
  });

  it('empty fixture is an empty array (for the no-evaluations empty state)', () => {
    expect(Array.isArray(fixturePolicyResultsEmpty)).toBe(true);
    expect(fixturePolicyResultsEmpty.length).toBe(0);
  });

  it('PolicyResult.policy_body_format is "yaml" whenever policy_body is set', () => {
    for (const r of fixturePolicyResultsWithDrift) {
      if (r.policy_body) {
        expect(r.policy_body_format).toBe('yaml');
      }
    }
  });
});
