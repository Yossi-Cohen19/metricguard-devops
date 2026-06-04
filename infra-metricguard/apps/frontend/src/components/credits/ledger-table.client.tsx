"use client";

import { useMemo, useState } from 'react';
import {
  useReactTable,
  getCoreRowModel,
  getSortedRowModel,
  getFilteredRowModel,
  flexRender,
  createColumnHelper,
  type SortingState,
  type ColumnFiltersState,
} from '@tanstack/react-table';
import { unifyLedger, applyDemoMode, toCsv, type LedgerInput, type LedgerRow, type LedgerType } from '@/lib/credits/ledger';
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

const columnHelper = createColumnHelper<LedgerRow>();

export function LedgerTable({ input, demoMode }: LedgerTableProps) {
  const [typeFilter, setTypeFilter] = useState<'all' | LedgerType>('all');
  const [sorting, setSorting] = useState<SortingState>([{ id: 'date', desc: true }]);
  const [columnFilters, setColumnFilters] = useState<ColumnFiltersState>([]);

  const rows = useMemo(() => unifyLedger(input), [input]);
  const visible = useMemo(
    () => (typeFilter === 'all' ? rows : rows.filter((r) => r.type === typeFilter)),
    [rows, typeFilter],
  );

  const columns = useMemo(
    () => [
      columnHelper.accessor('date', {
        id: 'date',
        header: ({ column }) => (
          <button
            type="button"
            onClick={() => column.toggleSorting(column.getIsSorted() === 'asc')}
            className="inline-flex items-center gap-1 uppercase tracking-wider text-xs text-muted-foreground"
          >
            Date
            {column.getIsSorted() === 'asc' ? ' ▲' : column.getIsSorted() === 'desc' ? ' ▼' : ''}
          </button>
        ),
        cell: (info) => formatDate(info.getValue()),
        enableSorting: true,
        enableColumnFilter: false,
      }),
      columnHelper.accessor('type', {
        id: 'type',
        header: () => <span className="uppercase tracking-wider text-xs text-muted-foreground">Type</span>,
        cell: (info) => <LedgerRowTypeChip type={info.getValue()} />,
        enableSorting: false,
        enableColumnFilter: false,
      }),
      columnHelper.accessor('delta', {
        id: 'delta',
        header: ({ column }) => (
          <button
            type="button"
            onClick={() => column.toggleSorting(column.getIsSorted() === 'asc')}
            className="inline-flex items-center gap-1 uppercase tracking-wider text-xs text-muted-foreground"
          >
            Δ
            {column.getIsSorted() === 'asc' ? ' ▲' : column.getIsSorted() === 'desc' ? ' ▼' : ''}
          </button>
        ),
        cell: (info) => {
          const v = info.getValue();
          return (
            <span className={v > 0 ? 'text-mg-ok' : v < 0 ? 'text-muted-foreground' : ''}>
              {v > 0 ? '+' : ''}
              {v}
            </span>
          );
        },
        enableSorting: true,
        enableColumnFilter: false,
      }),
      columnHelper.accessor('balance_after', {
        id: 'balance_after',
        header: () => <span className="uppercase tracking-wider text-xs text-muted-foreground">Balance</span>,
        cell: (info) => info.getValue(),
        enableSorting: false,
        enableColumnFilter: false,
      }),
      columnHelper.accessor('reference', {
        id: 'reference',
        header: () => <span className="uppercase tracking-wider text-xs text-muted-foreground">Reference</span>,
        cell: (info) => {
          const row = info.row.original;
          const ref = info.getValue();
          if (row.type === 'purchase' && ref.startsWith('cs_')) {
            return (
              <a href={stripeUrl(ref)} target="_blank" rel="noreferrer" className="underline">
                Receipt
              </a>
            );
          }
          return ref;
        },
        enableSorting: false,
        enableColumnFilter: true,
        filterFn: 'includesString',
      }),
      columnHelper.accessor('context', {
        id: 'context',
        header: () => <span className="uppercase tracking-wider text-xs text-muted-foreground">Context</span>,
        cell: (info) => info.getValue(),
        enableSorting: false,
        enableColumnFilter: false,
      }),
    ],
    [],
  );

  const table = useReactTable({
    data: visible,
    columns,
    state: { sorting, columnFilters },
    onSortingChange: setSorting,
    onColumnFiltersChange: setColumnFilters,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
  });

  function exportCsv() {
    const anon = createAnonymizer();
    // CSV exports the FULL unifyLedger row set, NOT the filtered view.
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

  const referenceColumn = table.getColumn('reference');

  return (
    <section aria-labelledby="ledger-h">
      <div className="flex items-center justify-between mb-3">
        <h2 id="ledger-h" className="text-2xl font-bold tracking-tight">Ledger</h2>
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
          <input
            type="text"
            placeholder="Filter reference"
            value={(referenceColumn?.getFilterValue() as string) ?? ''}
            onChange={(e) => referenceColumn?.setFilterValue(e.target.value)}
            className="text-sm rounded-md border border-border bg-background px-2 py-1"
            aria-label="Filter reference"
          />
          <Button variant="secondary" size="sm" onClick={exportCsv}>Export CSV</Button>
        </div>
      </div>
      <div className="overflow-x-auto rounded-lg border border-border">
        <table role="table" className="w-full text-sm">
          <thead className="bg-muted/50 text-xs text-muted-foreground uppercase tracking-wider">
            {table.getHeaderGroups().map((hg) => (
              <tr role="row" key={hg.id}>
                {hg.headers.map((header) => {
                  const align = header.column.id === 'delta' || header.column.id === 'balance_after' ? 'text-right' : 'text-left';
                  return (
                    <th key={header.id} className={`${align} px-3 py-2`}>
                      {header.isPlaceholder
                        ? null
                        : flexRender(header.column.columnDef.header, header.getContext())}
                    </th>
                  );
                })}
              </tr>
            ))}
          </thead>
          <tbody>
            {table.getRowModel().rows.length === 0 ? (
              <tr data-testid="ledger-empty-row">
                <td
                  colSpan={6}
                  className="px-3 py-8 text-center text-sm text-muted-foreground"
                >
                  No ledger entries yet — purchases, coupons, and in-flight reservations will appear here.
                </td>
              </tr>
            ) : (
              table.getRowModel().rows.map((row) => (
                <tr
                  role="row"
                  data-testid="ledger-row"
                  key={row.id}
                  className="border-t border-border"
                >
                  {row.getVisibleCells().map((cell) => {
                    const id = cell.column.id;
                    let cls = 'px-3 py-2';
                    if (id === 'date') cls += ' whitespace-nowrap';
                    if (id === 'delta' || id === 'balance_after') cls += ' text-right tabular-nums';
                    if (id === 'reference') cls += ' font-mono text-xs';
                    if (id === 'context') cls += ' text-xs text-muted-foreground';
                    return (
                      <td key={cell.id} className={cls}>
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </td>
                    );
                  })}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
