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
  pass: 'border-[var(--mg-ok)]/35 bg-[var(--mg-ok)]/20 text-[var(--mg-ok)] hover:bg-[var(--mg-ok)]/30',
  fail: 'border-[var(--mg-danger)]/35 bg-[var(--mg-danger)]/30 text-[var(--mg-danger)] hover:bg-[var(--mg-danger)]/40',
  absent: 'border-border bg-muted text-muted-foreground hover:bg-muted/80',
};

const CELL_LABEL: Record<MatrixRow['cells'][number]['status'], string> = {
  pass: 'P',
  fail: 'F',
  absent: '-',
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
            className={`h-7 w-7 rounded-sm border text-center font-mono text-[10px] font-semibold ${CELL_BG[cell.status]}`}
          >
            {CELL_LABEL[cell.status]}
          </td>
        );
      })}
    </tr>
  );
}
