"use client";

import { X } from "lucide-react";
import type { ActiveFilters } from "@/lib/findings/filter-axes";
import { FILTER_AXES } from "@/lib/findings/filter-axes";
import { classifierSignalLabel } from "@/lib/findings/trace-labels";

function pillValueLabel(axis: keyof ActiveFilters, value: string): string {
  if (axis === "classification") return classifierSignalLabel(value);
  return value;
}

export function FindingsActiveFilterPills({
  filters,
  onRemove,
}: {
  filters: ActiveFilters;
  onRemove: (axis: keyof ActiveFilters, value: string | null) => void;
}) {
  const pills: Array<{ axis: keyof ActiveFilters; value: string | null; label: string }> = [];
  for (const a of FILTER_AXES) {
    if (a.boolean) {
      if (filters[a.key] === true) pills.push({ axis: a.key, value: null, label: a.label });
    } else {
      const arr = filters[a.key] as string[];
      for (const v of arr) {
        pills.push({ axis: a.key, value: v, label: `${a.label}: ${pillValueLabel(a.key, v)}` });
      }
    }
  }
  if (pills.length === 0) return null;

  return (
    <div className="flex flex-wrap items-center gap-1.5" aria-label="Active filters">
      {pills.map((p, i) => (
        <span
          key={`${p.axis}:${p.value ?? ''}:${i}`}
          data-testid="filter-pill"
          className="inline-flex items-center gap-1 rounded-full border border-border bg-card px-2 py-0.5 text-xs"
        >
          {p.label}
          <button
            type="button"
            aria-label={`Remove ${p.label}`}
            className="-mr-0.5 inline-flex h-4 w-4 items-center justify-center rounded-full hover:bg-accent"
            onClick={() => onRemove(p.axis, p.value)}
          >
            <X className="h-3 w-3" />
          </button>
        </span>
      ))}
    </div>
  );
}
