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
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Grid3x3 aria-hidden="true" className="h-4 w-4" />
            Scope Matrix
          </CardTitle>
          <CardDescription>No evaluations to chart yet.</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const matrix = deriveScopeMatrix(results, { maxColumns: 7 });

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Grid3x3 aria-hidden="true" className="h-4 w-4" />
          Scope Matrix
        </CardTitle>
        <CardDescription>
          Rows = scopes. Columns = last {matrix.columns.length} evaluation
          {matrix.columns.length === 1 ? '' : 's'} (oldest &rarr; newest).
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="overflow-x-auto">
          <table className="border-separate border-spacing-0">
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
