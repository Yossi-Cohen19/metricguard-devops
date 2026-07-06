// Plan 2 Inc 4 Task 4.5 — ScopeMatrixCard (RSC).
//
// RSC because deriveScopeMatrix is pure + serializable; only per-row hover
// state is a client concern, so the row is split out into a `.client.tsx`
// island. This matches Spec 2 §6.3's "(RSC; rows are client islands for
// hover)" shape and keeps the serialized payload tiny.
//
// Adapted from the plan literal: ScopeMatrixColumn carries `evaluation_id`
// + `evaluated_at` only (no `repository`), so the header-cell title uses
// the evaluated_at timestamp on its own.

import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Grid3x3 } from 'lucide-react';
import type { PolicyResult } from '@/lib/policies/types';
import { deriveScopeMatrix } from '@/lib/policies/derive-scope-matrix';
import { ScopeMatrixRow } from './scope-matrix-row.client';

interface Props {
  results: PolicyResult[];
}

export function ScopeMatrixCard({ results }: Props) {
  if (results.length === 0) {
    return null;
  }

  const matrix = deriveScopeMatrix(results, { maxColumns: 7 });
  const hasOnlyDefaultScope = matrix.rows.length <= 1 && matrix.rows[0]?.scope === 'scope:default';
  if (matrix.rows.length === 0 || hasOnlyDefaultScope) {
    return null;
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Grid3x3 aria-hidden="true" className="h-4 w-4" />
          Scope Matrix
        </CardTitle>
        <CardDescription>
          Each row is a policy scope; each column is one of the last {matrix.columns.length} CI
          evaluation{matrix.columns.length === 1 ? '' : 's'} from oldest to newest.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            <span className="h-3 w-3 rounded-sm border border-[var(--mg-ok)]/35 bg-[var(--mg-ok)]/20" />
            passed
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-3 w-3 rounded-sm border border-[var(--mg-danger)]/35 bg-[var(--mg-danger)]/30" />
            failed
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-3 w-3 rounded-sm border border-border bg-muted" />
            not evaluated in that failing run
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="border-separate border-spacing-0">
            <caption className="sr-only">
              Last seven policy evaluation outcomes by policy scope.
            </caption>
            <thead>
              <tr>
                <th scope="col" className="sr-only">Scope</th>
                {matrix.columns.map((col, idx) => (
                  <th
                    key={col.evaluation_id}
                    scope="col"
                    data-col-idx={idx}
                    className="px-1 py-1 text-center font-mono text-[10px] text-muted-foreground"
                    title={new Date(col.evaluated_at).toLocaleString()}
                  >
                    {new Date(col.evaluated_at).toLocaleDateString(undefined, { month: 'numeric', day: 'numeric' })}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {matrix.rows.map((row) => (
                <ScopeMatrixRow key={row.scope} row={row} />
              ))}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  );
}
