"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import type { OwnerTrendPoint } from "@/lib/api";

// Plan 4 Phase 2 Task 8.7 — PodiumSparkline (96×24 inline-SVG trend strip).
//
// NO recharts: the entire chart is a single <path> drawn by hand on a 96×24
// viewBox. Keeps the /teams route under the 130 KB perf budget (Spec 1) and
// avoids dragging the ~95 KB recharts bundle into a client island that only
// renders three tiny sparklines.
//
// The svg uses `currentColor` for stroke so the parent (PodiumCard) controls
// the accent via a Tailwind text color class (text-amber-400 / text-zinc-300
// / text-orange-700) — same color tokens the medal icon above uses, so the
// strip visually anchors to its rank without per-rank CSS state.
//
// The `.client.tsx` suffix matches the parent PodiumCard's `use client`
// boundary; the sparkline itself uses no state but lives in the same
// island so React can hydrate it without an extra round trip.

export interface PodiumSparklineProps {
  /** Week-keyed cost points; rendered left-to-right in the order received. */
  points: OwnerTrendPoint[];
  /** Tailwind text color class. Sets currentColor for stroke. */
  className?: string;
  /** Optional aria-label override. Defaults to a generic "Trend" label. */
  ariaLabel?: string;
}

const VIEW_W = 96;
const VIEW_H = 24;
const PAD_X = 1;
const PAD_Y = 2;

/**
 * Build the SVG path `d` attribute for the cost series.
 * - Single point or all-equal series → flat baseline at vertical center.
 * - >1 point with variance → linear interpolation between (x, y) coords
 *   where x is evenly spaced across [PAD_X, VIEW_W-PAD_X] and y is
 *   normalized into [PAD_Y, VIEW_H-PAD_Y] (top=max, bottom=min).
 */
function buildPath(points: OwnerTrendPoint[]): string {
  if (points.length === 0) return "";
  const innerW = VIEW_W - PAD_X * 2;
  const innerH = VIEW_H - PAD_Y * 2;
  const baseline = PAD_Y + innerH / 2;

  if (points.length === 1) {
    // Just draw a horizontal hyphen centered.
    const y = baseline;
    return `M${PAD_X},${y} L${VIEW_W - PAD_X},${y}`;
  }

  const costs = points.map((p) => p.cost);
  const min = Math.min(...costs);
  const max = Math.max(...costs);
  const range = max - min;
  const stepX = innerW / (points.length - 1);

  const coords = points.map((p, i) => {
    const x = PAD_X + stepX * i;
    let y: number;
    if (range === 0) {
      y = baseline;
    } else {
      // Normalize so max cost is at the TOP of the viewBox (smaller y).
      const norm = (p.cost - min) / range;
      y = PAD_Y + (1 - norm) * innerH;
    }
    return `${x.toFixed(2)},${y.toFixed(2)}`;
  });
  return `M${coords[0]} ${coords.slice(1).map((c) => `L${c}`).join(" ")}`;
}

export function PodiumSparkline({ points, className, ariaLabel }: PodiumSparklineProps) {
  const d = React.useMemo(() => buildPath(points), [points]);

  return (
    <svg
      data-testid="podium-sparkline"
      role="img"
      aria-label={ariaLabel ?? "Cost trend over the selected window"}
      viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
      preserveAspectRatio="none"
      className={cn("h-6 w-24", className)}
    >
      {d ? (
        <path
          d={d}
          fill="none"
          stroke="currentColor"
          strokeWidth={1.5}
          strokeLinecap="round"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      ) : null}
    </svg>
  );
}
