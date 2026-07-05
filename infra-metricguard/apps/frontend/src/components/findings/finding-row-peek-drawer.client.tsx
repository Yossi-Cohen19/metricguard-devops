"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { AnimatePresence, m } from "motion/react";
import { fetchFindingDetail, type FindingDetail } from "@/lib/api";
import { SPRING } from "@/lib/motion";

/**
 * Spec 2 §4.2(e): hover-peek diff drawer.
 *
 * A thin drawer that opens beneath a hovered row in the findings table
 * after a 300 ms hover-delay (delay handled by the parent table). It
 * lazily fetches the FindingDetail on first open and shows:
 *   - file_path:start_line header
 *   - first 3 lines of code_before
 *   - first 3 lines of code_after when a suggested replacement snippet exists
 *   - "Open remediation" link to /findings/[id]
 *
 * One-at-a-time invariant: the parent table holds a single `peekId`
 * state; only one drawer can be open at any moment.
 *
 * Behaviour:
 *   - Disabled on touch + prefers-reduced-motion (parent gates the
 *     hover-delay; this component just renders what it's told).
 *   - SPRING.soft transitions on mount/unmount.
 *   - Skeleton placeholder while the fetch is in flight.
 *   - Esc closes via onClose callback.
 */
export interface FindingRowPeekDrawerProps {
  openId: string | null;
  licenseKey: string;
  filePath: string;
  startLine: number;
  findingId: string;
  onClose: () => void;
}

export function FindingRowPeekDrawer({
  openId,
  licenseKey,
  filePath,
  startLine,
  findingId,
  onClose,
}: FindingRowPeekDrawerProps) {
  const [detail, setDetail] = useState<FindingDetail | null>(null);
  const [loading, setLoading] = useState(false);

  // Lazy fetch on first open. Re-fetch when the open finding changes.
  useEffect(() => {
    if (openId === null) return;
    let cancelled = false;
    setLoading(true);
    setDetail(null);
    fetchFindingDetail(licenseKey, openId)
      .then((d) => {
        if (!cancelled) {
          setDetail(d);
          setLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [openId, licenseKey]);

  // Esc closes.
  useEffect(() => {
    if (openId === null) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openId, onClose]);

  if (openId === null) return null;

  const before = (detail?.code_before ?? []).slice(0, 3);
  const after = (detail?.code_after ?? []).slice(0, 3);
  const hasBefore = before.length > 0;
  const hasAfter = after.length > 0;
  // FindingSummary lacks start_line; prefer fetched detail when the prop
  // is missing or non-positive. Test passes 42 explicitly.
  const displayLine = startLine > 0 ? startLine : detail?.start_line ?? 0;

  return (
    <AnimatePresence>
      <m.div
        key={openId}
        initial={{ opacity: 0, y: -4 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -4 }}
        transition={SPRING.soft}
        className="rounded-md border bg-muted/30 px-4 py-3"
        data-testid="peek-drawer"
        role="region"
        aria-label={`Peek for ${findingId}`}
      >
        <div className="flex items-center justify-between gap-2 mb-2">
          <code className="text-xs font-mono text-muted-foreground">
            {filePath}:{displayLine}
          </code>
          <Link
            href={`/findings/${findingId}`}
            className="text-xs text-primary hover:underline"
          >
            Open remediation →
          </Link>
        </div>

        {loading || !detail ? (
          <div
            data-testid="peek-skeleton"
            className="space-y-1.5"
            aria-busy="true"
            aria-label="Loading remediation preview"
          >
            <div className="h-3 w-3/4 rounded bg-muted/60 animate-pulse" />
            <div className="h-3 w-2/3 rounded bg-muted/60 animate-pulse" />
            <div className="h-3 w-1/2 rounded bg-muted/60 animate-pulse" />
          </div>
        ) : !hasBefore && !hasAfter ? (
          <div className="rounded bg-muted/40 p-2 text-xs text-muted-foreground">
            Open the finding for remediation guidance.
          </div>
        ) : (
          <div
            className={
              hasBefore && hasAfter
                ? "grid grid-cols-1 gap-3 text-xs font-mono md:grid-cols-2"
                : "grid grid-cols-1 gap-3 text-xs font-mono"
            }
          >
            {hasBefore && (
              <div>
                <div className="text-[10px] uppercase tracking-wide text-muted-foreground mb-1">
                  {hasAfter ? "Before" : "Current code"}
                </div>
                <pre className="rounded bg-severity-critical/5 p-2 overflow-x-auto whitespace-pre-wrap">
                  {before.map((line, i) => (
                    <div key={i} className="text-severity-critical/90">
                      {line}
                    </div>
                  ))}
                </pre>
              </div>
            )}
            {hasAfter && (
              <div>
                <div className="text-[10px] uppercase tracking-wide text-muted-foreground mb-1">
                  After
                </div>
                <pre className="rounded bg-severity-resolved/5 p-2 overflow-x-auto whitespace-pre-wrap">
                  {after.map((line, i) => (
                    <div key={i} className="text-severity-resolved/90">
                      {line}
                    </div>
                  ))}
                </pre>
              </div>
            )}
          </div>
        )}
      </m.div>
    </AnimatePresence>
  );
}
