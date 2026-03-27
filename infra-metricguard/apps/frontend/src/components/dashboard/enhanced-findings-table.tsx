"use client";

import { useState, useMemo, useTransition } from "react";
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
import { useRouter } from "next/navigation";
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
import { bulkUpdateFindingsAction } from "@/lib/actions";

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
}

export function EnhancedFindingsTable({ data }: Props) {
  const router = useRouter();
  const [sorting, setSorting] = useState<SortingState>([{ id: "estimated_monthly_cost", desc: true }]);
  const [severityFilter, setSeverityFilter] = useState<string>("all");
  const [showSuppressed, setShowSuppressed] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [isPending, startTransition] = useTransition();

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

  const filteredData = useMemo(() => {
    let result = data;
    if (!showSuppressed) {
      result = result.filter(f => f.status !== "suppressed");
    }
    if (severityFilter !== "all") {
      result = result.filter(f => f.severity === severityFilter);
    }
    return result;
  }, [data, showSuppressed, severityFilter]);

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
        />
      ),
      size: 40,
    }),
    columnHelper.accessor("rule_id", {
      header: "Rule",
      cell: (info) => <code className="text-xs font-mono">{info.getValue()}</code>,
    }),
    columnHelper.accessor("severity", {
      header: ({ column }) => (
        <button className="flex items-center gap-1" onClick={() => column.toggleSorting()}>
          Severity <ArrowUpDown className="h-3 w-3" />
        </button>
      ),
      cell: (info) => {
        const val = info.getValue();
        return <Badge variant={severityVariant[val] || "default"}>{val}</Badge>;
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
          <span className="text-xs font-mono text-blue-400">{val}</span>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        );
      },
    }),
    columnHelper.accessor("estimated_monthly_cost", {
      header: ({ column }) => (
        <button className="flex items-center gap-1" onClick={() => column.toggleSorting()}>
          Est. Cost <ArrowUpDown className="h-3 w-3" />
        </button>
      ),
      cell: (info) => (
        <span className="font-mono text-sm text-red-400 font-medium">
          ${info.getValue().toLocaleString()}
        </span>
      ),
    }),
    columnHelper.accessor("confidence", {
      header: ({ column }) => (
        <button className="flex items-center gap-1" onClick={() => column.toggleSorting()}>
          Confidence <ArrowUpDown className="h-3 w-3" />
        </button>
      ),
      cell: (info) => {
        const val = info.getValue();
        const pct = Math.round(val * 100);
        const color = pct >= 90 ? "text-green-400" : pct >= 70 ? "text-yellow-400" : "text-red-400";
        return <span className={`text-sm font-medium ${color}`}>{pct}%</span>;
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
        <div className="flex items-center gap-2">
          <Filter className="h-4 w-4 text-muted-foreground" />
          {["all", "critical", "high", "medium", "low"].map((sev) => (
            <Button
              key={sev}
              variant={severityFilter === sev ? "default" : "outline"}
              size="sm"
              onClick={() => setSeverityFilter(sev)}
              className="h-7 text-xs capitalize"
            >
              {sev}
            </Button>
          ))}
        </div>

        <div className="flex items-center gap-3">
          {suppressedCount > 0 && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setShowSuppressed(!showSuppressed)}
              className="gap-1.5 text-xs"
            >
              {showSuppressed ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              {showSuppressed ? "Hide" : "Show"} {suppressedCount} suppressed
            </Button>
          )}

          {selectedIds.size > 0 && (
            <div className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground">{selectedIds.size} selected</span>
              <Button
                variant="outline"
                size="sm"
                className="h-7 text-xs"
                disabled={isPending}
                onClick={() => handleBulkAction("suppressed")}
              >
                {isPending ? "Updating..." : "Suppress"}
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="h-7 text-xs"
                disabled={isPending}
                onClick={() => handleBulkAction("resolved")}
              >
                {isPending ? "Updating..." : "Resolve"}
              </Button>
            </div>
          )}
        </div>
      </div>

      {/* Table */}
      <Card>
        <CardContent className="p-0">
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
                table.getRowModel().rows.map((row) => (
                  <TableRow
                    key={row.id}
                    className={`cursor-pointer ${row.original.status === "suppressed" ? "opacity-50" : ""}`}
                    onClick={(e) => {
                      // Don't navigate when clicking checkbox
                      if ((e.target as HTMLElement).closest('[role="checkbox"]')) return;
                      router.push(`/findings/${row.original.id}`);
                    }}
                  >
                    {row.getVisibleCells().map((cell) => (
                      <TableCell key={cell.id}>
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </TableCell>
                    ))}
                  </TableRow>
                ))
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
          >
            Next
          </Button>
        </div>
      </div>
    </div>
  );
}
