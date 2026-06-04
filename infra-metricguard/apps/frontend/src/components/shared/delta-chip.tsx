"use client";

import * as React from "react";
import { m, useReducedMotion } from "motion/react";
import { cn } from "@/lib/utils";
import { DURATION, EASE } from "@/lib/motion";
import { computeDelta, formatDelta } from "@/lib/teams/delta";

// Spec 2 §3.2 — shared delta chip. Used by Teams (rows + KPIs) and Credits.
// Tabular-nums count-up over slow 320ms inOutQuart on prop change.
// prefers-reduced-motion -> instant swap (no animation).

export interface DeltaChipProps {
  current: number;
  previous: number;
  kind: "currency" | "count";
  className?: string;
}

function directionWord(direction: "up" | "down" | "flat"): string {
  return direction === "up" ? "increase" : direction === "down" ? "decrease" : "no change";
}

export function DeltaChip({ current, previous, kind, className }: DeltaChipProps) {
  const reduce = useReducedMotion();
  const delta = React.useMemo(() => computeDelta(current, previous), [current, previous]);

  // Plan 4 Phase 2 Task 8.5 — when both sides are zero there is no meaningful
  // comparison to render. Emit a muted/italic "— no prior data" fallback so
  // the leaderboard's KPI strip can drive it through per-tile sums when the
  // prior-period dataset is empty (brand-new tenant / period before any scan).
  // Hooks above this branch — keep order stable per React rules.
  if (current === 0 && previous === 0) {
    return (
      <span
        data-testid="delta-chip"
        aria-label="no prior data"
        className={cn("text-xs italic text-muted-foreground/50", className)}
      >
        — no prior data
      </span>
    );
  }

  const label = formatDelta(delta, kind);
  const colorClass =
    delta.direction === "up"
      ? "text-mg-danger"
      : delta.direction === "down"
        ? "text-mg-ok"
        : "text-muted-foreground";

  return (
    <m.span
      data-testid="delta-chip"
      aria-label={`${directionWord(delta.direction)}: ${label}`}
      className={cn(
        "inline-flex items-baseline gap-1 text-xs font-medium tabular-nums",
        colorClass,
        className,
      )}
      key={`${current}:${previous}:${kind}`}
      initial={reduce ? false : { opacity: 0.6, y: -1 }}
      animate={{ opacity: 1, y: 0 }}
      transition={reduce ? { duration: 0.00001 } : { duration: DURATION.slow, ease: EASE.inOutQuart }}
    >
      {label}
    </m.span>
  );
}
