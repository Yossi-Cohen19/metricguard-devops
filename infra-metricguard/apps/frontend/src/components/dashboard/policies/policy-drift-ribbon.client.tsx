// Plan 2 Inc 4 Task 4.4 — PolicyDriftRibbon.
//
// Sticky chip surfacing the most recent policy_hash change on a repo. Uses
// the --mg-warn design-system token (Plan 1 Inc 1 Task 1.6); the cinematic-D
// danger-glow token is intentionally NOT used here — that glow is gated to
// `src/components/hero/**` by `scripts/check-danger-glow-scope.sh`.
//
// Field-name note: the plan literal referenced `old_hash`/`new_hash`/
// `old_body`/`new_body` + a flat `evaluations_ago`. Task 4.2 shipped the
// canonical entry as `PolicyDriftEntry` with `previous_*`/`current_*` shape
// and no derived `evaluations_ago`. To preserve the ribbon's display contract
// without modifying derive-drift.ts (Task 4.2 is already merged) the ribbon's
// public `DriftEvent` extends `PolicyDriftEntry` with the display-only fields
// the parent supplies from the drift derivation pipeline.

"use client";

import { AlertTriangle, GitCommit } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import type { PolicyDriftEntry } from "@/lib/policies/derive-drift";

/**
 * Ribbon-facing drift event: the canonical entry plus display-only fields
 * the data shaper computes from the surrounding evaluation series.
 */
export interface DriftEvent extends PolicyDriftEntry {
  /**
   * Optional integer count of evaluations between the previous-hash row and
   * the current-hash row, supplied by the data shaper. Used purely for the
   * "N evaluation(s) ago" label.
   */
  evaluations_ago?: number;
}

interface Props {
  events: DriftEvent[];
  onOpen: (event: DriftEvent) => void;
}

function evaluationsAgoLabel(n: number | undefined): string | null {
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0) return null;
  return n === 1 ? "1 evaluation ago" : `${n} evaluations ago`;
}

export function PolicyDriftRibbon({ events, onOpen }: Props) {
  if (events.length === 0) return null;
  // Spec 2 §6.2(a): surface the most recent drift event; multiple-event UI is v2.
  const evt = events[0]!;
  const agoLabel = evaluationsAgoLabel(evt.evaluations_ago);
  return (
    <div
      role="region"
      aria-label="Policy drift detected"
      className="sticky top-16 z-20 flex items-center justify-between gap-4 rounded-lg border border-[var(--mg-warn)]/30 bg-[var(--mg-warn)]/5 px-4 py-3"
    >
      <div className="flex items-center gap-3 text-sm">
        <AlertTriangle aria-hidden="true" className="h-4 w-4 text-[var(--mg-warn)]" />
        <span>
          Policy changed on <code className="font-mono">{evt.repository}</code>
          {agoLabel && (
            <>
              {" "}
              <span className="text-muted-foreground">{agoLabel}</span>
            </>
          )}{" "}
          <span className="inline-flex items-center gap-1 font-mono text-xs">
            <GitCommit aria-hidden="true" className="h-3 w-3" />
            <span>{evt.previous_hash.slice(0, 6)}</span>
            <span aria-hidden="true">→</span>
            <span>{evt.current_hash.slice(0, 6)}</span>
          </span>
        </span>
        {evt.degraded && (
          <Badge variant="outline" className="text-[10px] uppercase">
            hash-only
          </Badge>
        )}
      </div>
      <Button size="sm" variant="outline" onClick={() => onOpen(evt)}>
        View diff
      </Button>
    </div>
  );
}
