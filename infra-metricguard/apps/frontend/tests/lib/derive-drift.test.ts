// Plan 2 Inc 4 Task 4.2 — tests for pure deriveDrift helper.
//
// deriveDrift groups PolicyResult rows by repository, sorts each repo's series
// chronologically, then surfaces the most recent policy_hash change within a
// configurable lookback window. When the YAML body is missing for either side
// of the change, the entry is marked `degraded=true` so the drift drawer can
// fall back to a hash-only render.

import { describe, expect, it } from 'vitest';

import { deriveDrift } from '@/lib/policies/derive-drift';
import type { PolicyResult } from '@/lib/policies/types';

// deriveDrift intentionally defaults `now` to the real clock. These fixtures
// are from the 2026-06-01 policy-drift work (543c6318a/a01b87121), so pin the
// clock near the fixture dates instead of letting the 30-day lookback age out.
const DRIFT_TEST_NOW = new Date('2026-05-31T00:00:00Z');

function makeResult(overrides: Partial<PolicyResult>): PolicyResult {
  return {
    id: 'pr_1',
    report_id: 'rep_1',
    org_id: 'org_1',
    policy_hash: 'h1',
    passed: true,
    violations: [],
    evaluated_at: '2026-05-31T00:00:00Z',
    repository: 'acme/web',
    ...overrides,
  };
}

describe('deriveDrift', () => {
  it('returns empty array when no hash change exists per repo', () => {
    const results: PolicyResult[] = [
      makeResult({ id: 'a', policy_hash: 'h1', evaluated_at: '2026-05-30T00:00:00Z' }),
      makeResult({ id: 'b', policy_hash: 'h1', evaluated_at: '2026-05-31T00:00:00Z' }),
    ];
    expect(deriveDrift(results)).toEqual([]);
  });

  it('detects the most recent hash change per repository', () => {
    const results: PolicyResult[] = [
      makeResult({ id: 'a', repository: 'acme/web', policy_hash: 'h1', evaluated_at: '2026-05-29T00:00:00Z', policy_body: 'k: 1' }),
      makeResult({ id: 'b', repository: 'acme/web', policy_hash: 'h2', evaluated_at: '2026-05-30T00:00:00Z', policy_body: 'k: 2' }),
      makeResult({ id: 'c', repository: 'acme/api', policy_hash: 'k1', evaluated_at: '2026-05-31T00:00:00Z', policy_body: 'k: 3' }),
    ];
    const drift = deriveDrift(results, { now: DRIFT_TEST_NOW });
    expect(drift).toHaveLength(1);
    expect(drift[0].repository).toBe('acme/web');
    expect(drift[0].previous_hash).toBe('h1');
    expect(drift[0].current_hash).toBe('h2');
    expect(drift[0].degraded).toBe(false);
  });

  it('marks degraded=true when policy bodies are missing on either side (partial)', () => {
    const results: PolicyResult[] = [
      makeResult({ id: 'a', policy_hash: 'h1', evaluated_at: '2026-05-29T00:00:00Z' }),
      makeResult({ id: 'b', policy_hash: 'h2', evaluated_at: '2026-05-30T00:00:00Z', policy_body: 'k: 1' }),
    ];
    const drift = deriveDrift(results, { now: DRIFT_TEST_NOW });
    expect(drift).toHaveLength(1);
    expect(drift[0].degraded).toBe(true);
    expect(drift[0].previous_body).toBeUndefined();
    expect(drift[0].current_body).toBe('k: 1');
  });

  it('marks degraded=true and leaves bodies undefined when ALL bodies are missing', () => {
    // Both sides of the hash change lack a policy_body — there is no YAML to
    // diff, so the drawer must fall back to hash-only mode (degraded=true).
    const results: PolicyResult[] = [
      makeResult({ id: 'a', policy_hash: 'h1', evaluated_at: '2026-05-29T00:00:00Z' }),
      makeResult({ id: 'b', policy_hash: 'h2', evaluated_at: '2026-05-30T00:00:00Z' }),
    ];
    const drift = deriveDrift(results, { now: DRIFT_TEST_NOW });
    expect(drift).toHaveLength(1);
    expect(drift[0].degraded).toBe(true);
    expect(drift[0].previous_body).toBeUndefined();
    expect(drift[0].current_body).toBeUndefined();
  });

  it('honors the lookback window and drops older changes', () => {
    const results: PolicyResult[] = [
      makeResult({ id: 'a', policy_hash: 'h1', evaluated_at: '2026-01-01T00:00:00Z' }),
      makeResult({ id: 'b', policy_hash: 'h2', evaluated_at: '2026-01-02T00:00:00Z' }),
    ];
    const drift = deriveDrift(results, { lookbackMs: 24 * 60 * 60 * 1000, now: new Date('2026-05-31T00:00:00Z') });
    expect(drift).toEqual([]);
  });
});
