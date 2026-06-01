"use client";

import { useCallback, useEffect, useRef } from "react";
import { AnimatePresence, m } from "motion/react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { FindingSummary } from "@/lib/api";
import { SPRING } from "@/lib/motion";

function formatUsd(n: number): string {
  return `$${Math.round(n).toLocaleString()}`;
}

export type BulkStatus = "suppressed" | "resolved";

export function FindingsBulkActionBar({
  selected,
  onCommit,
  onClear,
}: {
  selected: FindingSummary[];
  onCommit: (ids: string[], status: BulkStatus) => void;
  onClear: () => void;
}) {
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current);
  }, []);

  const totalSavings = selected.reduce((s, f) => s + (f.estimated_monthly_cost || 0), 0);
  const totalMinutes = selected.reduce((s, f) => s + (f.estimated_fix_minutes || 0), 0);

  const fire = useCallback((status: BulkStatus) => {
    const ids = selected.map((f) => f.id);
    if (timerRef.current) clearTimeout(timerRef.current);
    let cancelled = false;
    toast.message(`${ids.length} findings will be ${status}`, {
      action: {
        label: "Undo",
        onClick: () => {
          cancelled = true;
          if (timerRef.current) clearTimeout(timerRef.current);
        },
      },
      duration: 4000,
    });
    timerRef.current = setTimeout(() => {
      if (!cancelled) {
        onCommit(ids, status);
        onClear();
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
          <div className="flex items-baseline gap-4 text-sm">
            <span className="font-semibold tabular-nums">{selected.length} selected</span>
            <span className="text-xs text-muted-foreground tabular-nums">{formatUsd(totalSavings)} savings if resolved</span>
            <span className="text-xs text-muted-foreground tabular-nums">~{totalMinutes} minutes if fixed</span>
          </div>
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => fire("suppressed")}>Suppress</Button>
            <Button type="button" variant="outline" size="sm" onClick={() => fire("resolved")}>Resolve</Button>
            <Button type="button" variant="ghost" size="sm" onClick={onClear}>Clear</Button>
          </div>
        </m.div>
      )}
    </AnimatePresence>
  );
}
