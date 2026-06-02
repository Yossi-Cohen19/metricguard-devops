// Plan 2 Inc 4 Task 4.4 — PolicyDriftDrawer.
//
// Side-by-side YAML diff at metricguard-policy.yml using the existing
// CodeDiff component (`@/components/dashboard/code-diff`). Parent-controlled
// open/onClose: the ribbon's View-diff button drives mount/unmount via the
// Radix Sheet's documented controlled API (`open` + `onOpenChange`).
//
// Falls back to a clear hash-only message when either side's `previous_body`
// or `current_body` is missing (i.e. `event.degraded`). Field names follow
// the actual `PolicyDriftEntry` shape exported by Task 4.2 (previous_/current_,
// NOT old_/new_).
//
// Audit batch rank=18 — was a hand-rolled <div role="dialog" aria-modal>
// that didn't trap focus, didn't restore focus on close, and ignored Escape.
// Sheet wraps Radix Dialog primitives, which give all three for free.

"use client";

import { CodeDiff } from "@/components/dashboard/code-diff";
import { Sheet, SheetContent, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import type { DriftEvent } from "@/components/dashboard/policies/policy-drift-ribbon.client";

interface Props {
  event: DriftEvent;
  open: boolean;
  onClose: () => void;
}

export function PolicyDriftDrawer({ event, open, onClose }: Props) {
  const hashOnly = event.degraded || !event.previous_body || !event.current_body;

  return (
    <Sheet open={open} onOpenChange={(v) => !v && onClose()}>
      <SheetContent
        side="right"
        className="w-full max-w-2xl flex flex-col gap-4"
        aria-label={`Policy drift on ${event.repository}`}
      >
        <header>
          <SheetTitle className="text-base font-semibold">
            Policy diff — <code className="font-mono">{event.repository}</code>
          </SheetTitle>
          <SheetDescription className="mt-1 text-xs text-muted-foreground">
            <span className="font-mono">{event.previous_hash.slice(0, 8)}</span> →{" "}
            <span className="font-mono">{event.current_hash.slice(0, 8)}</span>
          </SheetDescription>
        </header>

        {hashOnly ? (
          <div className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">
            <p>policy_bodies not available for this repository.</p>
            <p className="mt-2">
              Showing hash-only drift. To enable full YAML diffs, upgrade the SaaS API to
              persist policy bodies keyed by <code className="font-mono">policy_hash</code>.
            </p>
          </div>
        ) : (
          <div className="flex-1 overflow-auto">
            <CodeDiff
              codeBefore={event.previous_body!}
              codeAfter={event.current_body!}
              filePath="metricguard-policy.yml"
              startLine={1}
              language="yaml"
            />
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
