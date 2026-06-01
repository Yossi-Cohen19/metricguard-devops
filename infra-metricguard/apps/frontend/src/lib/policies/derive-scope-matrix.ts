// Plan 2 Inc 4 Task 4.2 — pure deriveScopeMatrix helper.
//
// Spec 2 §6.2(b) "Scope × Evaluation matrix":
//   rows    = unique violation scopes (default `scope:default` when absent)
//   cols    = last N evaluations, sorted oldest → newest, capped at maxColumns
//   cells   = { status, message?, evaluation_id }
//
// "Status" semantics:
//   - 'fail'   — at least one violation in that result names this scope
//   - 'pass'   — the result is overall-passing AND no violation names this scope
//   - 'absent' — the result is overall-failing but no violation in it names
//                this scope (i.e. another scope failed, this one was untouched)
//
// Zero React, zero browser APIs.

import type { PolicyResult, PolicyViolation } from './types';

export type ScopeMatrixStatus = 'pass' | 'fail' | 'absent';

export interface ScopeMatrixCell {
  status: ScopeMatrixStatus;
  message?: string;
  evaluation_id: string;
}

export interface ScopeMatrixColumn {
  evaluation_id: string;
  evaluated_at: string;
}

export interface ScopeMatrixRow {
  scope: string;
  cells: ScopeMatrixCell[];
}

export interface ScopeMatrix {
  columns: ScopeMatrixColumn[];
  rows: ScopeMatrixRow[];
}

export interface DeriveScopeMatrixOptions {
  /** Maximum number of evaluation columns to surface. Defaults to 7. */
  maxColumns?: number;
}

const DEFAULT_MAX_COLUMNS = 7;
const DEFAULT_SCOPE = 'scope:default';

function scopeOf(v: PolicyViolation): string {
  return v.scope && v.scope.length > 0 ? v.scope : DEFAULT_SCOPE;
}

/**
 * Produce a Scope × Evaluation matrix for the violation drilldown view.
 *
 * Pure data: no React, no DOM, deterministic ordering.
 */
export function deriveScopeMatrix(
  results: ReadonlyArray<PolicyResult>,
  options: DeriveScopeMatrixOptions = {},
): ScopeMatrix {
  if (results.length === 0) {
    return { columns: [], rows: [] };
  }

  const maxColumns = options.maxColumns ?? DEFAULT_MAX_COLUMNS;

  // Sort all results oldest → newest, then keep the most recent `maxColumns`
  // (still oldest → newest). This matches the spec's "last N evaluations".
  const sorted = [...results].sort(
    (a, b) => new Date(a.evaluated_at).getTime() - new Date(b.evaluated_at).getTime(),
  );
  const tail = sorted.slice(Math.max(0, sorted.length - maxColumns));

  const columns: ScopeMatrixColumn[] = tail.map((r) => ({
    evaluation_id: r.id,
    evaluated_at: r.evaluated_at,
  }));

  // Collect every distinct scope across the windowed evaluations. A scope
  // appears as a row even if it only fails in one evaluation.
  const scopes = new Set<string>();
  for (const r of tail) {
    if (r.violations.length === 0) {
      // Surface the default row even for clean evaluations, so the matrix is
      // never empty when there is at least one result.
      scopes.add(DEFAULT_SCOPE);
      continue;
    }
    for (const v of r.violations) {
      scopes.add(scopeOf(v));
    }
  }

  const rows: ScopeMatrixRow[] = Array.from(scopes)
    .sort()
    .map((scope) => {
      const cells: ScopeMatrixCell[] = tail.map((r) => {
        const hit = r.violations.find((v) => scopeOf(v) === scope);
        if (hit) {
          return { status: 'fail', message: hit.message, evaluation_id: r.id };
        }
        if (r.passed) {
          return { status: 'pass', evaluation_id: r.id };
        }
        return { status: 'absent', evaluation_id: r.id };
      });
      return { scope, cells };
    });

  return { columns, rows };
}
