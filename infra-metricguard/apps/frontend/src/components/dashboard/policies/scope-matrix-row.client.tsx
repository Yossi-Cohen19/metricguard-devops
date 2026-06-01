// Plan 2 Inc 4 Task 4.5 — ScopeMatrixRow client island.
//
// One <tr> per scope. Each cell carries its own aria-label so screen readers
// can announce "<scope> evaluation <i> of <N>: <status>[ — <message>]" without
// the user having to inspect a tooltip. Cell backgrounds use the cinematic-D
// token aliases (--mg-ok / --mg-danger / bg-muted) — never the hero-only
// glow token (Spec §10 Risk 8 boundary).
//
// Adapted from the plan literal: the type exported by derive-scope-matrix.ts
// is `ScopeMatrixRow` (aliased here as `MatrixRow` to keep the plan body
// readable), and the third cell status is `absent` (not `missing`).
"use client";

import type { ScopeMatrixRow as MatrixRow } from '@/lib/policies/derive-scope-matrix';

interface Props {
  row: MatrixRow;
}

const CELL_BG: Record<MatrixRow['cells'][number]['status'], string> = {
  pass: 'bg-[var(--mg-ok)]/20 hover:bg-[var(--mg-ok)]/30',
  fail: 'bg-[var(--mg-danger)]/30 hover:bg-[var(--mg-danger)]/40',
  absent: 'bg-muted hover:bg-muted/80',
};

export function ScopeMatrixRow({ row }: Props) {
  return (
    <tr>
      <th scope="row" className="px-3 py-1.5 text-left font-mono text-xs text-muted-foreground">
        {row.scope}
      </th>
      {row.cells.map((cell, idx) => {
        const label =
          cell.status === 'fail'
            ? `${row.scope} evaluation ${idx + 1} of ${row.cells.length}: fail — ${cell.message ?? 'no message'}`
            : `${row.scope} evaluation ${idx + 1} of ${row.cells.length}: ${cell.status}`;
        return (
          <td
            key={cell.evaluation_id}
            data-col-idx={idx}
            aria-label={label}
            title={cell.message ?? cell.status}
            className={`h-7 w-7 border border-border/40 ${CELL_BG[cell.status]}`}
          />
        );
      })}
    </tr>
  );
}
