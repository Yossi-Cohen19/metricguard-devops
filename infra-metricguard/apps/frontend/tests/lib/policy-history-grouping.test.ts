import { describe, expect, it } from 'vitest';
import {
  displayRepositoryLabel,
  groupPolicyHistory,
  REDACTED_REPOSITORY_LABEL,
} from '@/lib/policies/group-history';
import type { PolicyResult } from '@/lib/policies/types';

function result(overrides: Partial<PolicyResult>): PolicyResult {
  return {
    id: 'pol-1',
    report_id: 'rep-1',
    org_id: 'org-1',
    policy_hash: 'hash-a',
    passed: false,
    violations: [{
      rule: 'cost.max_daily_usd',
      message: 'FAILED - 80 findings at or above HIGH',
      threshold: '80',
      actual: '81',
      finding_ids: ['f-1', 'f-2'],
    }],
    evaluated_at: '2026-07-06T10:00:00.000Z',
    repository: 'acme/api',
    ...overrides,
  };
}

describe('groupPolicyHistory', () => {
  it('groups by repository and sorts groups by latest evaluation newest first', () => {
    const groups = groupPolicyHistory([
      result({ id: 'api-old', repository: 'acme/api', evaluated_at: '2026-07-04T10:00:00.000Z' }),
      result({ id: 'worker-new', repository: 'acme/worker', evaluated_at: '2026-07-06T10:00:00.000Z' }),
      result({ id: 'api-new', repository: 'acme/api', evaluated_at: '2026-07-05T10:00:00.000Z' }),
    ]);

    expect(groups).toHaveLength(2);
    expect(groups[0]!.repository).toBe('acme/worker');
    expect(groups[1]!.repository).toBe('acme/api');
    expect(groups[1]!.latest.id).toBe('api-new');
  });

  it('collapses consecutive identical results within the capped repo history', () => {
    const groups = groupPolicyHistory([
      result({ id: 'a3', evaluated_at: '2026-07-06T12:00:00.000Z' }),
      result({ id: 'a2', evaluated_at: '2026-07-06T11:00:00.000Z' }),
      result({
        id: 'pass',
        passed: true,
        violations: [],
        policy_hash: 'hash-a',
        evaluated_at: '2026-07-06T10:00:00.000Z',
      }),
      result({ id: 'a1', evaluated_at: '2026-07-06T09:00:00.000Z' }),
    ]);

    expect(groups[0]!.entries).toHaveLength(3);
    expect(groups[0]!.entries[0]!.count).toBe(2);
    expect(groups[0]!.entries[1]!.result.passed).toBe(true);
    expect(groups[0]!.entries[2]!.count).toBe(1);
  });

  it('caps expanded history at 20 raw evaluations while preserving total count', () => {
    const rows = Array.from({ length: 25 }, (_, i) =>
      result({
        id: `r-${i}`,
        evaluated_at: new Date(Date.UTC(2026, 6, 6, 12, 0, 0) - i * 60_000).toISOString(),
      }),
    );

    const [group] = groupPolicyHistory(rows);

    expect(group!.totalResults).toBe(25);
    expect(group!.shownResults).toBe(20);
    expect(group!.entries[0]!.count).toBe(20);
  });

  it('renders blank and redacted repository names with the redacted display label', () => {
    expect(displayRepositoryLabel('redacted')).toBe(REDACTED_REPOSITORY_LABEL);
    expect(displayRepositoryLabel('')).toBe(REDACTED_REPOSITORY_LABEL);
  });
});
