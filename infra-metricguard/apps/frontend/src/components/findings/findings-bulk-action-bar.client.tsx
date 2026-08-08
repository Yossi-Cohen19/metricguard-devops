"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, m } from "motion/react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { FindingSummary } from "@/lib/api";
import { SPRING } from "@/lib/motion";
import { summarizeCostCoverage } from "@/lib/findings/cost-state";
import { CostEstimateValue } from "@/components/findings/cost-estimate-value";

function formatUsd(n: number): string {
  return `$${Math.round(n).toLocaleString()}`;
}

export type BulkStatus = "suppressed" | "resolved";
export type BulkCommitResult =
  | { success: true }
  | { success: false; error: string; committedIds?: string[]; failedIds?: string[] };

export function FindingsBulkActionBar({
  selected,
  onCommit,
  onClear,
}: {
  selected: FindingSummary[];
  onCommit: (ids: string[], status: BulkStatus) => Promise<BulkCommitResult> | BulkCommitResult;
  onClear: () => void;
}) {
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isCommitting, setIsCommitting] = useState(false);

  useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current);
  }, []);

  const cost = summarizeCostCoverage(selected);
  const totalMinutes = selected.reduce((s, f) => s + (f.estimated_fix_minutes || 0), 0);

  const fire = useCallback((status: BulkStatus) => {
    const ids = selected.map((f) => f.id);
    if (timerRef.current) clearTimeout(timerRef.current);
    let cancelled = false;
    setError(null);
    toast.message(`${ids.length} line${ids.length === 1 ? "" : "s"} will be ${status}`, {
      action: {
        label: "Undo",
        onClick: () => {
          cancelled = true;
          if (timerRef.current) clearTimeout(timerRef.current);
        },
      },
      duration: 4000,
    });
    timerRef.current = setTimeout(async () => {
      if (!cancelled) {
        setIsCommitting(true);
        try {
          const result = await onCommit(ids, status);
          if (result.success) {
            onClear();
          } else {
            setError(result.error || "Bulk action failed. Selection was preserved so you can retry.");
          }
        } catch (err) {
          setError(err instanceof Error ? err.message : "Bulk action failed. Selection was preserved so you can retry.");
        } finally {
          setIsCommitting(false);
        }
      }
    }, 4000);
  }, [selected, onCommit, onClear]);

  return (
    <AnimatePresence>
      {selected.length > 0 && (
        <m.div
          key="bulk-bar"
          initial={{ y: 80, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: 80, opacity: 0 }}
          transition={SPRING.snappy}
          className="pointer-events-auto fixed inset-x-0 bottom-0 z-40 mx-auto flex max-w-3xl items-center justify-between gap-3 rounded-t-md border border-b-0 border-border bg-popover px-4 py-3 shadow-2xl"
          style={{ paddingBottom: 'calc(0.75rem + env(safe-area-inset-bottom, 0px))' }}
          role="region"
          aria-label="Bulk actions"
        >
          <div className="min-w-0 space-y-1 text-sm">
            <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
              <span className="font-semibold tabular-nums">
                {selected.length} line{selected.length === 1 ? "" : "s"} selected
              </span>
              <CostEstimateValue
                formattedKnownValue={`${formatUsd(cost.knownTotal)} savings if resolved`}
                coverage={cost}
                className="text-xs text-muted-foreground tabular-nums"
              />
              <span className="text-xs text-muted-foreground tabular-nums">~{totalMinutes} minutes if fixed</span>
            </div>
            {error && (
              <p className="max-w-xl text-xs font-medium text-destructive" role="alert">
                {error}
              </p>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" size="sm" disabled={isCommitting} onClick={() => fire("suppressed")}>Suppress</Button>
            <Button type="button" variant="outline" size="sm" disabled={isCommitting} onClick={() => fire("resolved")}>Resolve</Button>
            <Button type="button" variant="ghost" size="sm" disabled={isCommitting} onClick={onClear}>Clear</Button>
          </div>
        </m.div>
      )}
    </AnimatePresence>
  );
}
