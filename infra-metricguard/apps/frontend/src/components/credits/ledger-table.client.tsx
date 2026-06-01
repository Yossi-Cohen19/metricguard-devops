"use client";

import { useMemo, useState } from 'react';
import { unifyLedger, applyDemoMode, toCsv, type LedgerInput, type LedgerType } from '@/lib/credits/ledger';
import { createAnonymizer } from '@/lib/demo-mode/anonymize';
import { LedgerRowTypeChip } from './ledger-row-type-chip';
import { Button } from '@/components/ui/button';

function stripeUrl(session: string): string {
  return `https://checkout.stripe.com/c/pay/${session}`;
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: '2-digit' });
}

export interface LedgerTableProps {
  input: LedgerInput;
  demoMode: boolean;
  open?: boolean; // for tests
}

export function LedgerTable({ input, demoMode }: LedgerTableProps) {
  const [typeFilter, setTypeFilter] = useState<'all' | LedgerType>('all');
  const rows = useMemo(() => unifyLedger(input), [input]);
  const visible = typeFilter === 'all' ? rows : rows.filter((r) => r.type === typeFilter);

  function exportCsv() {
    const anon = createAnonymizer();
    const exportRows = demoMode ? applyDemoMode(rows, anon) : rows;
    const csv = toCsv(exportRows);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `metricguard-credits-ledger-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <section aria-labelledby="ledger-h">
      <div className="flex items-center justify-between mb-3">
        <h2 id="ledger-h" className="text-xl font-semibold">Ledger</h2>
        <div className="flex items-center gap-2">
          <label className="text-xs text-muted-foreground" htmlFor="ledger-type">Filter by type</label>
          <select
            id="ledger-type"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as 'all' | LedgerType)}
            className="text-sm rounded-md border border-border bg-background px-2 py-1"
          >
            <option value="all">All</option>
            <option value="purchase">Purchase</option>
            <option value="coupon">Coupon</option>
            <option value="reservation">Reservation</option>
            <option value="refund">Refund</option>
          </select>
          <Button variant="secondary" size="sm" onClick={exportCsv}>Export CSV</Button>
        </div>
      </div>
      <div className="overflow-x-auto rounded-lg border border-border">
        <table role="table" className="w-full text-sm">
          <thead className="bg-muted/50 text-xs text-muted-foreground uppercase tracking-wider">
            <tr role="row">
              <th className="text-left px-3 py-2">Date</th>
              <th className="text-left px-3 py-2">Type</th>
              <th className="text-right px-3 py-2">Δ</th>
              <th className="text-right px-3 py-2">Balance</th>
              <th className="text-left px-3 py-2">Reference</th>
              <th className="text-left px-3 py-2">Context</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((r, i) => (
              <tr role="row" key={`${r.date}-${r.reference}-${i}`} className="border-t border-border">
                <td className="px-3 py-2 whitespace-nowrap">{formatDate(r.date)}</td>
                <td className="px-3 py-2"><LedgerRowTypeChip type={r.type} /></td>
                <td className={`px-3 py-2 text-right tabular-nums ${r.delta > 0 ? 'text-mg-ok' : r.delta < 0 ? 'text-muted-foreground' : ''}`}>{r.delta > 0 ? '+' : ''}{r.delta}</td>
                <td className="px-3 py-2 text-right tabular-nums">{r.balance_after}</td>
                <td className="px-3 py-2 font-mono text-xs">
                  {r.type === 'purchase' && r.reference.startsWith('cs_') ? (
                    <a href={stripeUrl(r.reference)} target="_blank" rel="noreferrer" className="underline">Receipt</a>
                  ) : (
                    r.reference
                  )}
                </td>
                <td className="px-3 py-2 text-xs text-muted-foreground">{r.context}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
