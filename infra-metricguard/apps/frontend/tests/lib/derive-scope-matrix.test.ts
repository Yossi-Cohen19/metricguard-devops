// Plan 2 Inc 4 Task 4.2 — tests for pure deriveScopeMatrix helper.
//
// Spec 2 §6.2(b) "Scope × Evaluation matrix":
//   - rows  = unique violation scopes (default `scope:default` when missing)
//   - cols  = last N evaluations, sorted oldest → newest, capped at maxColumns
//   - cells = { status: 'pass' | 'fail' | 'absent', message?, evaluation_id }

import { describe, expect, it } from 'vitest';

import { deriveScopeMatrix } from '@/lib/policies/derive-scope-matrix';
import type { PolicyResult } from '@/lib/policies/types';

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

describe('deriveScopeMatrix', () => {
  it('returns empty matrix when no results given', () => {
    expect(deriveScopeMatrix([])).toEqual({ columns: [], rows: [] });
  });

  it('uses scope:default when violation.scope is absent', () => {
    const results: PolicyResult[] = [
      makeResult({ id: 'a', passed: false, violations: [{ rule: 'cost.max', message: 'over budget' }] }),
    ];
    const matrix = deriveScopeMatrix(results);
    expect(matrix.rows).toHaveLength(1);
    expect(matrix.rows[0].scope).toBe('scope:default');
    expect(matrix.rows[0].cells[0].status).toBe('fail');
  });

  it('groups multiple scopes into separate rows', () => {
    const results: PolicyResult[] = [
      makeResult({
        id: 'a',
        passed: false,
        violations: [
          { rule: 'cost.max', message: 'team a over', scope: 'team:platform' },
          { rule: 'cost.max', message: 'team b over', scope: 'team:data' },
        ],
      }),
    ];
    const matrix = deriveScopeMatrix(results);
    const scopes = matrix.rows.map((r) => r.scope).sort();
    expect(scopes).toEqual(['team:data', 'team:platform']);
  });

  it('caps the columns at maxColumns and sorts oldest → newest', () => {
    const results: PolicyResult[] = Array.from({ length: 12 }, (_, i) =>
      makeResult({
        id: `pr_${i}`,
        evaluated_at: new Date(2026, 4, 1 + i).toISOString(),
        violations: [{ rule: 'cost.max', message: 'over', scope: 'scope:default' }],
        passed: false,
      })
    );
    const matrix = deriveScopeMatrix(results, { maxColumns: 7 });
    expect(matrix.columns).toHaveLength(7);
    const dates = matrix.columns.map((c) => c.evaluated_at);
    const sorted = [...dates].sort();
    expect(dates).toEqual(sorted);
  });
});
