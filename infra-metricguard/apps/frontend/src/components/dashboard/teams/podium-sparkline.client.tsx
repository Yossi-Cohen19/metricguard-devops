"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import type { OwnerTrendPoint } from "@/lib/api";
import { costCoverageComplete } from "@/lib/findings/cost-state";
import {
  aggregateTrendCostCoverage,
  trendPointCostCoverage,
} from "@/lib/teams/monetary";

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
function buildPaths(points: OwnerTrendPoint[]): string[] {
  if (points.length === 0) return [];
  const innerW = VIEW_W - PAD_X * 2;
  const innerH = VIEW_H - PAD_Y * 2;
  const baseline = PAD_Y + innerH / 2;
  const pointCoverage = points.map(trendPointCostCoverage);
  const drawable = points
    .map((point, index) => ({ point, index, coverage: pointCoverage[index] }))
    .filter(({ coverage }) => costCoverageComplete(coverage) || coverage.knownCount > 0);
  if (drawable.length === 0) return [];

  const costs = drawable.map(({ coverage }) => coverage.knownTotal);
  const min = Math.min(...costs);
  const max = Math.max(...costs);
  const range = max - min;
  const stepX = points.length > 1 ? innerW / (points.length - 1) : 0;
  const coordinate = (index: number, cost: number) => {
    const x = points.length === 1 ? PAD_X + innerW / 2 : PAD_X + stepX * index;
    let y: number;
    if (range === 0) {
      y = baseline;
    } else {
      // Normalize so max cost is at the TOP of the viewBox (smaller y).
      const norm = (cost - min) / range;
      y = PAD_Y + (1 - norm) * innerH;
    }
    return { x, y, serialized: `${x.toFixed(2)},${y.toFixed(2)}` };
  };

  const segments: Array<Array<{ x: number; y: number; serialized: string }>> = [];
  let current: Array<{ x: number; y: number; serialized: string }> = [];
  points.forEach((point, index) => {
    const coverage = pointCoverage[index];
    if (!costCoverageComplete(coverage) && coverage.knownCount === 0) {
      if (current.length > 0) segments.push(current);
      current = [];
      return;
    }
    current.push(coordinate(index, coverage.knownTotal));
  });
  if (current.length > 0) segments.push(current);

  return segments.map((segment) => {
    if (segment.length === 1) {
      const [{ x, y }] = segment;
      return `M${Math.max(PAD_X, x - 2).toFixed(2)},${y.toFixed(2)} L${Math.min(VIEW_W - PAD_X, x + 2).toFixed(2)},${y.toFixed(2)}`;
    }
    return `M${segment[0].serialized} ${segment.slice(1).map((coord) => `L${coord.serialized}`).join(" ")}`;
  });
}

export function PodiumSparkline({ points, className, ariaLabel }: PodiumSparklineProps) {
  const paths = React.useMemo(() => buildPaths(points), [points]);
  const coverage = React.useMemo(() => aggregateTrendCostCoverage(points), [points]);
  const complete = costCoverageComplete(coverage);
  const unavailable = !complete && coverage.knownCount === 0;
  const disclosure = unavailable
    ? "monetary trend unavailable"
    : complete
      ? "complete monetary trend"
      : "known subtotal trend with incomplete monetary coverage";

  return (
    <svg
      data-testid="podium-sparkline"
      data-cost-state={complete ? "stated" : unavailable ? "unavailable" : "partial"}
      role="img"
      aria-label={`${ariaLabel ?? "Cost trend over the selected window"}; ${disclosure}`}
      viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
      preserveAspectRatio="none"
      className={cn("h-6 w-24", className)}
    >
      {paths.map((d, index) => (
        <path
          key={`${index}:${d}`}
          d={d}
          fill="none"
          stroke="currentColor"
          strokeWidth={1.5}
          strokeLinecap="round"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      ))}
    </svg>
  );
}
