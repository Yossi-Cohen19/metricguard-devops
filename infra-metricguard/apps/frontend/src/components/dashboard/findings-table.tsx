"use client";

import { useState } from "react";
import Link from "next/link";
import {
  useReactTable,
  getCoreRowModel,
  getSortedRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  flexRender,
  type ColumnDef,
  type SortingState,
  type ColumnFiltersState,
} from "@tanstack/react-table";
import { ArrowUpDown, ChevronLeft, ChevronRight } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

export interface FindingRow {
  id: string;
  rule: string;
  severity: "Critical" | "High" | "Medium" | "Low";
  repo: string;
  file: string;
  cost: number;
  confidence: number;
  status: "Open" | "Resolved";
}

const severityVariant: Record<string, "critical" | "high" | "medium" | "low"> = {
  Critical: "critical",
  High: "high",
  Medium: "medium",
  Low: "low",
};

const columns: ColumnDef<FindingRow>[] = [
  {
    accessorKey: "rule",
    header: ({ column }) => (
      <Button variant="ghost" size="sm" className="-ml-3 h-8" onClick={() => column.toggleSorting()}>
        Rule <ArrowUpDown className="ml-1 h-3 w-3" />
      </Button>
    ),
    cell: ({ row }) => <code className="text-xs font-medium">{row.getValue("rule")}</code>,
  },
  {
    accessorKey: "severity",
    header: ({ column }) => (
      <Button variant="ghost" size="sm" className="-ml-3 h-8" onClick={() => column.toggleSorting()}>
        Severity <ArrowUpDown className="ml-1 h-3 w-3" />
      </Button>
    ),
    cell: ({ row }) => {
      const sev = row.getValue("severity") as string;
      return <Badge variant={severityVariant[sev] || "outline"}>{sev}</Badge>;
    },
    sortingFn: (a, b) => {
      const order = { Critical: 0, High: 1, Medium: 2, Low: 3 };
      return (order[a.getValue("severity") as keyof typeof order] ?? 4) -
             (order[b.getValue("severity") as keyof typeof order] ?? 4);
    },
  },
  {
    accessorKey: "repo",
    header: "Repository",
    cell: ({ row }) => <span className="text-muted-foreground">{row.getValue("repo")}</span>,
  },
  {
    accessorKey: "file",
    header: "Location",
    cell: ({ row }) => <code className="text-xs text-muted-foreground">{row.getValue("file")}</code>,
  },
  {
    accessorKey: "cost",
    header: ({ column }) => (
      <Button variant="ghost" size="sm" className="-ml-3 h-8" onClick={() => column.toggleSorting()}>
        Est. Cost <ArrowUpDown className="ml-1 h-3 w-3" />
      </Button>
    ),
    cell: ({ row }) => (
      <span className="font-mono text-xs text-red-400">
        ${(row.getValue("cost") as number).toLocaleString()}
      </span>
    ),
  },
  {
    accessorKey: "confidence",
    header: ({ column }) => (
      <Button variant="ghost" size="sm" className="-ml-3 h-8" onClick={() => column.toggleSorting()}>
        Confidence <ArrowUpDown className="ml-1 h-3 w-3" />
      </Button>
    ),
    cell: ({ row }) => {
      const val = row.getValue("confidence") as number;
      const color = val >= 0.9 ? "text-green-400" : val >= 0.7 ? "text-yellow-400" : "text-red-400";
      return <span className={`text-xs font-medium ${color}`}>{(val * 100).toFixed(0)}%</span>;
    },
  },
  {
    accessorKey: "status",
    header: "Status",
    cell: ({ row }) => {
      const status = row.getValue("status") as string;
      return (
        <Badge variant={status === "Resolved" ? "success" : "outline"} className="text-xs">
          {status}
        </Badge>
      );
    },
  },
];

interface Props {
  data: FindingRow[];
}

export function FindingsTable({ data }: Props) {
  const [sorting, setSorting] = useState<SortingState>([{ id: "cost", desc: true }]);
  const [columnFilters, setColumnFilters] = useState<ColumnFiltersState>([]);
  const [severityFilter, setSeverityFilter] = useState<string>("all");

  const filteredData = severityFilter === "all"
    ? data
    : data.filter((d) => d.severity.toLowerCase() === severityFilter);

  const table = useReactTable({
    data: filteredData,
    columns,
    state: { sorting, columnFilters },
    onSortingChange: setSorting,
    onColumnFiltersChange: setColumnFilters,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    initialState: { pagination: { pageSize: 10 } },
  });

  const severities = ["all", "critical", "high", "medium", "low"];

  return (
    <div className="space-y-4">
      {/* Severity filter */}
      <div className="flex gap-2">
        {severities.map((sev) => (
          <Button
            key={sev}
            variant={severityFilter === sev ? "default" : "outline"}
            size="sm"
            onClick={() => setSeverityFilter(sev)}
            className="capitalize"
          >
            {sev}
          </Button>
        ))}
      </div>

      {/* Table */}
      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              {table.getHeaderGroups().map((hg) => (
                <tr key={hg.id} className="border-b bg-muted/50">
                  {hg.headers.map((header) => (
                    <th key={header.id} className="px-4 py-3 text-left font-medium text-muted-foreground">
                      {header.isPlaceholder ? null : flexRender(header.column.columnDef.header, header.getContext())}
                    </th>
                  ))}
                </tr>
              ))}
            </thead>
            <tbody>
              {table.getRowModel().rows.map((row) => (
                <Link key={row.id} href={`/findings/${row.original.id}`} className="contents">
                  <tr className="cursor-pointer border-b transition-colors hover:bg-muted/50">
                    {row.getVisibleCells().map((cell) => (
                      <td key={cell.id} className="px-4 py-3">
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </td>
                    ))}
                  </tr>
                </Link>
              ))}
              {table.getRowModel().rows.length === 0 && (
                <tr>
                  <td colSpan={columns.length} className="px-4 py-8 text-center text-muted-foreground">
                    No findings match the current filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="flex items-center justify-between border-t px-4 py-3">
          <p className="text-xs text-muted-foreground">
            {filteredData.length} finding{filteredData.length !== 1 ? "s" : ""}
          </p>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => table.previousPage()}
              disabled={!table.getCanPreviousPage()}
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <span className="text-xs text-muted-foreground">
              Page {table.getState().pagination.pageIndex + 1} of {table.getPageCount()}
            </span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => table.nextPage()}
              disabled={!table.getCanNextPage()}
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </Card>
    </div>
  );
}
