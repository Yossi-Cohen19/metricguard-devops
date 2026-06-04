"use client";

import { Fragment, useState, useMemo, useTransition, useCallback, useEffect, useRef } from "react";
import Link from "next/link";
import {
  useReactTable,
  getCoreRowModel,
  getSortedRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  createColumnHelper,
  flexRender,
  type SortingState,
} from "@tanstack/react-table";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import {
  ArrowUpDown,
  Eye,
  EyeOff,
  Filter,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { toast } from "sonner";
import type { FindingSummary } from "@/lib/api";
import { formatUsd } from "@/lib/format/usd";
import { bulkUpdateFindingsAction } from "@/lib/actions";
import { fixRoi } from "@/lib/findings/fix-roi";
import { FindingRowSSAChip } from "@/components/findings/finding-row-ssa-chip.client";
import { FindingsFilterPalette } from "@/components/findings/findings-filter-palette.client";
import { FindingsActiveFilterPills } from "@/components/findings/findings-active-filter-pills.client";
import { FindingsBulkActionBar, type BulkStatus } from "@/components/findings/findings-bulk-action-bar.client";
import { FindingRowPeekDrawer } from "@/components/findings/finding-row-peek-drawer.client";
import { applyFilters, parseFilters, serializeFilters, type ActiveFilters } from "@/lib/findings/filter-axes";

const columnHelper = createColumnHelper<FindingSummary>();

const severityOrder: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };
const severityVariant: Record<string, "critical" | "high" | "medium" | "low" | "info"> = {
  critical: "critical",
  high: "high",
  medium: "medium",
  low: "low",
  info: "info",
};

interface Props {
  data: FindingSummary[];
  licenseKey?: string;
}

export function EnhancedFindingsTable({ data, licenseKey }: Props) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [isPending, startTransition] = useTransition();

  // URL-backed filter state — persisted across refresh and shareable.
  const severityFilter = searchParams.get("severity") || "all";
  const showSuppressed = searchParams.get("suppressed") === "1";

  const setQueryParam = useCallback(
    (key: string, value: string | null) => {
      const next = new URLSearchParams(searchParams.toString());
      if (value === null || value === "" || value === "all" || value === "0") {
        next.delete(key);
      } else {
        next.set(key, value);
      }
      const qs = next.toString();
      // Wrap in startTransition so rapid filter clicks don't spam the
      // route segment; React batches non-urgent route updates.
      startTransition(() => {
        router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
      });
    },
    [pathname, router, searchParams],
  );

  const setSeverityFilter = (sev: string) => setQueryParam("severity", sev);
  const setShowSuppressed = (on: boolean) => setQueryParam("suppressed", on ? "1" : null);

  // Spec 2 §4.2(c): URL-backed ActiveFilters across 7 axes.
  const filters: ActiveFilters = useMemo(
    () => parseFilters(searchParams),
    [searchParams],
  );
  const writeFilters = useCallback((next: ActiveFilters) => {
    const qs = serializeFilters(next);
    startTransition(() => router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false }));
  }, [pathname, router]);
  // rank=69: split the boolean toggle and the array-axis toggle into
  // discriminated branches so the type checker can see that
  // toggleBooleanAxis sets a boolean field and toggleArrayAxis pushes/
  // pulls a string from an array field. Drops the as-never + as-string[]
  // casts. JSON.parse(JSON.stringify) is replaced with a shallow spread
  // for the array fields (boolean fields don't need deep copies).
  const toggleBooleanAxis = useCallback((axis: 'has_ssa') => {
    writeFilters({ ...filters, [axis]: !filters[axis] });
  }, [filters, writeFilters]);
  const toggleArrayAxis = useCallback(
    (axis: Exclude<keyof ActiveFilters, 'has_ssa'>, value: string) => {
      const current = filters[axis];
      const i = current.indexOf(value);
      const updated = i >= 0
        ? [...current.slice(0, i), ...current.slice(i + 1)]
        : [...current, value];
      writeFilters({ ...filters, [axis]: updated });
    },
    [filters, writeFilters],
  );
  const toggleFilter = useCallback((axis: keyof ActiveFilters, value: string | null) => {
    if (value === null) {
      if (axis === 'has_ssa') toggleBooleanAxis(axis);
      return;
    }
    if (axis !== 'has_ssa') toggleArrayAxis(axis, value);
  }, [toggleBooleanAxis, toggleArrayAxis]);

  // Spec 2 §4.2(a): default sort = fix-ROI desc (was estimated_monthly_cost desc).
  const [sorting, setSorting] = useState<SortingState>([
    { id: 'fix_roi', desc: true },
  ]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  async function handleBulkAction(status: "suppressed" | "resolved") {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;

    const label = status === "suppressed" ? "Suppress" : "Resolve";
    startTransition(async () => {
      const result = await bulkUpdateFindingsAction(ids, status);
      if (result.success) {
        toast.success(`${result.updated} finding${result.updated !== 1 ? "s" : ""} ${status}`);
        setSelectedIds(new Set());
        router.refresh();
      } else {
        toast.error(`Failed to ${label.toLowerCase()} findings`, {
          description: result.error,
        });
      }
    });
  }

  // Spec 2 §4.2(d): bulk-action bar onCommit contract — adapts the (ids, status)
  // shape to the existing bulkUpdateFindingsAction (already returns the
  // {success, updated, error} envelope). 4 s undo lives inside the bar.
  const handleBulkCommit = useCallback(
    async (ids: string[], status: BulkStatus) => {
      const result = await bulkUpdateFindingsAction(ids, status);
      if (result.success) {
        toast.success(`${result.updated} finding${result.updated !== 1 ? "s" : ""} ${status}`);
        setSelectedIds(new Set());
        router.refresh();
      } else {
        toast.error(`Failed to ${status} findings`, { description: result.error });
      }
    },
    [router],
  );
  const clearSelection = useCallback(() => setSelectedIds(new Set()), []);

  // Spec 2 §4.2(e): hover-peek drawer. 300 ms hover-delay opens a thin
  // drawer under the row. One-at-a-time invariant via single peekId.
  // Disabled on touch + prefers-reduced-motion.
  const [peekId, setPeekId] = useState<string | null>(null);
  const peekTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [peekDisabled, setPeekDisabled] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const touch = window.matchMedia("(pointer: coarse)").matches;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    setPeekDisabled(touch || reduce);
  }, []);
  useEffect(() => () => {
    if (peekTimerRef.current) clearTimeout(peekTimerRef.current);
  }, []);
  const onRowEnter = useCallback(
    (id: string) => {
      if (peekDisabled || !licenseKey) return;
      if (peekTimerRef.current) clearTimeout(peekTimerRef.current);
      peekTimerRef.current = setTimeout(() => setPeekId(id), 300);
    },
    [peekDisabled, licenseKey],
  );
  const onRowLeave = useCallback(() => {
    if (peekTimerRef.current) {
      clearTimeout(peekTimerRef.current);
      peekTimerRef.current = null;
    }
  }, []);
  const closePeek = useCallback(() => setPeekId(null), []);

  const filteredData = useMemo(() => {
    // Spec §4.2(c): cmdk palette drives filters across 7 axes (severity legacy URL
    // tolerated by parseFilters). showSuppressed remains a separate hide/show toggle.
    let result = applyFilters(data, filters);
    if (!showSuppressed) {
      result = result.filter(f => f.status !== "suppressed");
    }
    return result;
  }, [data, filters, showSuppressed]);

  // Spec 2 §4.2(d): the bulk bar reads the intent-preview totals (savings + minutes)
  // off the selected rows, so we hand it the FindingSummary shape, not just ids.
  const selectedRows = useMemo(
    () => filteredData.filter((f) => selectedIds.has(f.id)),
    [filteredData, selectedIds],
  );

  const columns = useMemo(() => [
    columnHelper.display({
      id: "select",
      header: () => (
        <Checkbox
          checked={selectedIds.size > 0 && selectedIds.size === filteredData.length}
          onCheckedChange={(checked) => {
            if (checked) {
              setSelectedIds(new Set(filteredData.map(f => f.id)));
            } else {
              setSelectedIds(new Set());
            }
          }}
          aria-label="Select all rows"
        />
      ),
      cell: ({ row }) => (
        <Checkbox
          checked={selectedIds.has(row.original.id)}
          onCheckedChange={(checked) => {
            const next = new Set(selectedIds);
            if (checked) next.add(row.original.id);
            else next.delete(row.original.id);
            setSelectedIds(next);
          }}
          aria-label={`Select finding ${row.original.rule_id}`}
          onClick={(e) => e.stopPropagation()}
        />
      ),
      size: 40,
    }),
    columnHelper.accessor("rule_id", {
      header: "Rule",
      cell: (info) => {
        const row = info.row.original;
        const hasSsaChip = row.classification === 'TRUE_DANGER' && !!row.ssa_sink;
        return (
          <span
            className="inline-flex items-center"
            // Plan 4 Phase 2 Task 7.6 — populated-state audit harness selector.
            // Only stamped when the chip will actually render so the
            // /preview/findings audit fixture proves the SSA surface mounts.
            data-testid={hasSsaChip ? 'finding-row-ssa-chip' : undefined}
          >
            <code className="text-xs font-mono">{info.getValue()}</code>
            <FindingRowSSAChip
              classification={row.classification}
              ssaSink={row.ssa_sink}
            />
          </span>
        );
      },
    }),
    columnHelper.accessor("severity", {
      header: ({ column }) => (
        <button
          className="flex items-center gap-1 cursor-pointer"
          onClick={() => column.toggleSorting()}
          aria-sort={column.getIsSorted() === "asc" ? "ascending" : column.getIsSorted() === "desc" ? "descending" : "none"}
        >
          Severity <ArrowUpDown aria-hidden="true" className="h-3 w-3" />
        </button>
      ),
      cell: (info) => {
        const val = info.getValue();
        return <Badge variant={severityVariant[val] ?? "default"}>{val}</Badge>;
      },
      sortingFn: (a, b) => severityOrder[a.original.severity] - severityOrder[b.original.severity],
    }),
    columnHelper.accessor("repository", {
      header: "Repository",
      cell: (info) => <span className="text-muted-foreground text-sm">{info.getValue()}</span>,
    }),
    columnHelper.accessor("file_path", {
      header: "Location",
      cell: (info) => <code className="text-xs font-mono text-muted-foreground">{info.getValue()}</code>,
    }),
    columnHelper.accessor("owner", {
      header: "Owner",
      cell: (info) => {
        const val = info.getValue();
        return val ? (
          <span className="text-xs font-mono text-primary">{val}</span>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        );
      },
    }),
    columnHelper.accessor((row) => fixRoi(row), {
      id: 'fix_roi',
      header: 'Fix-ROI',
      cell: (info) => (
        <span className="font-mono tabular-nums text-xs text-muted-foreground">
          {info.getValue<number>().toFixed(0)} $/min
        </span>
      ),
      sortingFn: (a, b) => fixRoi(a.original) - fixRoi(b.original),
    }),
    columnHelper.accessor("estimated_monthly_cost", {
      header: ({ column }) => (
        <button
          className="flex items-center gap-1 cursor-pointer"
          onClick={() => column.toggleSorting()}
          aria-sort={column.getIsSorted() === "asc" ? "ascending" : column.getIsSorted() === "desc" ? "descending" : "none"}
        >
          Est. Cost <ArrowUpDown aria-hidden="true" className="h-3 w-3" />
        </button>
      ),
      cell: (info) => (
        <span className="font-mono text-sm text-severity-critical font-medium tabular-nums">
          {/* Audit batch rank=16 — locale-locked en-US formatter avoids SSR
              vs client-hydration thousands-separator divergence. */}
          {formatUsd(info.getValue())}
        </span>
      ),
    }),
    columnHelper.accessor("confidence", {
      header: ({ column }) => (
        <button
          className="flex items-center gap-1 cursor-pointer"
          onClick={() => column.toggleSorting()}
          aria-sort={column.getIsSorted() === "asc" ? "ascending" : column.getIsSorted() === "desc" ? "descending" : "none"}
        >
          Confidence <ArrowUpDown aria-hidden="true" className="h-3 w-3" />
        </button>
      ),
      cell: (info) => {
        const row = info.row.original;
        const val = row.confidence_score ?? info.getValue();
        const pct = Math.round(val * 100);
        const color =
          pct >= 90 ? "text-severity-resolved" :
          pct >= 70 ? "text-severity-medium" :
          "text-severity-critical";
        return <span className={`text-sm font-medium tabular-nums ${color}`}>{pct}%</span>;
      },
    }),
    columnHelper.accessor("fix_priority_score", {
      header: ({ column }) => (
        <button
          className="flex items-center gap-1 cursor-pointer"
          onClick={() => column.toggleSorting()}
          aria-sort={column.getIsSorted() === "asc" ? "ascending" : column.getIsSorted() === "desc" ? "descending" : "none"}
        >
          Priority <ArrowUpDown aria-hidden="true" className="h-3 w-3" />
        </button>
      ),
      cell: (info) => {
        const val = info.getValue();
        if (val == null) return <span className="text-xs text-muted-foreground">—</span>;
        const color = val >= 80 ? "text-severity-critical" : val >= 50 ? "text-severity-medium" : "text-muted-foreground";
        return <span className={`text-sm font-bold tabular-nums ${color}`}>{val}</span>;
      },
    }),
    columnHelper.accessor("fix_effort", {
      header: "Effort",
      cell: (info) => {
        const val = info.getValue();
        if (!val) return <span className="text-xs text-muted-foreground">—</span>;
        const minutes = info.row.original.estimated_fix_minutes;
        const color: Record<string, string> = { TRIVIAL: "text-severity-resolved", SIMPLE: "text-severity-low", MODERATE: "text-severity-medium", COMPLEX: "text-severity-critical" };
        return (
          <span className={`text-xs font-medium ${color[val] ?? "text-muted-foreground"}`}>
            {val}{minutes ? ` ~${minutes}m` : ""}
          </span>
        );
      },
    }),
    columnHelper.accessor("status", {
      header: "Status",
      cell: (info) => {
        const val = info.getValue();
        if (val === "resolved") return <Badge variant="success">Resolved</Badge>;
        if (val === "suppressed") return <Badge variant="secondary">Suppressed</Badge>;
        return <Badge variant="outline">Open</Badge>;
      },
    }),
  ], [filteredData, selectedIds]);

  const table = useReactTable({
    data: filteredData,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    initialState: { pagination: { pageSize: 15 } },
  });

  const suppressedCount = data.filter(f => f.status === "suppressed").length;

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <FindingsFilterPalette data={data} filters={filters} onToggle={toggleFilter} />
          <FindingsActiveFilterPills filters={filters} onRemove={toggleFilter} />
        </div>

        <div className="flex items-center gap-3">
          {suppressedCount > 0 && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setShowSuppressed(!showSuppressed)}
              className="gap-1.5 text-xs cursor-pointer"
            >
              {showSuppressed
                ? <EyeOff aria-hidden="true" className="h-3.5 w-3.5" />
                : <Eye aria-hidden="true" className="h-3.5 w-3.5" />}
              {showSuppressed ? "Hide" : "Show"} {suppressedCount} suppressed
            </Button>
          )}

          {selectedIds.size > 0 && (
            <div className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground">{selectedIds.size} selected</span>
              <Button
                variant="outline"
                size="sm"
                className="h-7 text-xs cursor-pointer"
                disabled={isPending}
                onClick={() => handleBulkAction("suppressed")}
              >
                {isPending ? "Updating…" : "Suppress"}
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="h-7 text-xs cursor-pointer"
                disabled={isPending}
                onClick={() => handleBulkAction("resolved")}
              >
                {isPending ? "Updating…" : "Resolve"}
              </Button>
            </div>
          )}
        </div>
      </div>

      {/* Table with horizontal scroll on small screens */}
      <Card>
        <CardContent className="p-0 overflow-x-auto">
          <Table>
            <TableHeader>
              {table.getHeaderGroups().map((headerGroup) => (
                <TableRow key={headerGroup.id}>
                  {headerGroup.headers.map((header) => (
                    <TableHead key={header.id}>
                      {header.isPlaceholder ? null : flexRender(header.column.columnDef.header, header.getContext())}
                    </TableHead>
                  ))}
                </TableRow>
              ))}
            </TableHeader>
            <TableBody>
              {table.getRowModel().rows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={columns.length} className="h-24 text-center text-muted-foreground">
                    No findings found.
                  </TableCell>
                </TableRow>
              ) : (
                table.getRowModel().rows.map((row) => {
                  const isSsaDanger =
                    row.original.classification === "TRUE_DANGER" &&
                    !!row.original.ssa_sink;
                  const isNoise = row.original.classification === "NOISE";
                  const isSuppressed = row.original.status === "suppressed";
                  const rowClasses = [
                    isSuppressed ? "opacity-50" : "",
                    isNoise ? "opacity-60" : "",
                  ]
                    .filter(Boolean)
                    .join(" ");
                  const f = row.original;
                  const showPeek = peekId === f.id && !!licenseKey;
                  return (
                  <Fragment key={row.id}>
                  <TableRow
                    className={rowClasses}
                    style={isSsaDanger ? { borderLeft: "2px solid var(--mg-danger)" } : undefined}
                    data-ssa-danger={isSsaDanger ? "true" : undefined}
                    // Plan 4 Phase 2 Task 7.6 — populated-state audit harness.
                    // Each row is a peek-drawer trigger (mouseenter -> 300 ms ->
                    // setPeekId). Stamped here so /preview/findings can assert
                    // the surface is mounted without exercising hover timing.
                    data-testid="finding-row-peek-trigger"
                    onMouseEnter={() => onRowEnter(f.id)}
                    onMouseLeave={onRowLeave}
                  >
                    {row.getVisibleCells().map((cell) => {
                      const isCheckbox = cell.column.id === "select";
                      if (isCheckbox) {
                        return (
                          <TableCell key={cell.id}>
                            {flexRender(cell.column.columnDef.cell, cell.getContext())}
                          </TableCell>
                        );
                      }
                      return (
                        <TableCell key={cell.id} className="p-0">
                          <Link
                            href={`/findings/${row.original.id}`}
                            className="block px-4 py-3 hover:bg-accent/30 transition-colors duration-150"
                            tabIndex={0}
                          >
                            {flexRender(cell.column.columnDef.cell, cell.getContext())}
                          </Link>
                        </TableCell>
                      );
                    })}
                  </TableRow>
                  {showPeek && licenseKey && (
                    <TableRow>
                      <TableCell colSpan={columns.length} className="p-2 bg-muted/10">
                        <FindingRowPeekDrawer
                          openId={peekId}
                          licenseKey={licenseKey}
                          filePath={f.file_path}
                          startLine={0}
                          findingId={f.id}
                          onClose={closePeek}
                        />
                      </TableCell>
                    </TableRow>
                  )}
                  </Fragment>
                  );
                })
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Pagination */}
      <div className="flex items-center justify-between text-sm text-muted-foreground">
        <span>{filteredData.length} findings</span>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => table.previousPage()}
            disabled={!table.getCanPreviousPage()}
            className="cursor-pointer"
          >
            Previous
          </Button>
          <span>
            Page {table.getState().pagination.pageIndex + 1} of {table.getPageCount()}
          </span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => table.nextPage()}
            disabled={!table.getCanNextPage()}
            className="cursor-pointer"
          >
            Next
          </Button>
        </div>
      </div>

      {/*
        Plan 4 Phase 2 Task 7.6 — populated-state audit harness slot.
        FindingsBulkActionBar is conditionally mounted (only when at least one
        row is selected). The slot wrapper is always present so the
        /preview/findings audit harness can assert the bar mount point exists
        without driving a selection. Behaviour is unchanged: the inner bar
        still renders/animates only when `selectedRows.length > 0`.
      */}
      <div data-testid="findings-bulk-action-bar">
        <FindingsBulkActionBar
          selected={selectedRows}
          onCommit={handleBulkCommit}
          onClear={clearSelection}
        />
      </div>
    </div>
  );
}
