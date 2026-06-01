// Plan 2 Inc 4 Task 4.4 — PolicyDriftDrawer.
//
// Side-by-side YAML diff at metricguard-policy.yml using the existing
// CodeDiff component (`@/components/dashboard/code-diff`). Parent-controlled
// open/onClose so the ribbon's View-diff button drives mount/unmount directly
// — Radix Sheet's trigger-based open state doesn't compose with the ribbon's
// imperative onOpen.
//
// Falls back to a clear hash-only message when either side's `previous_body`
// or `current_body` is missing (i.e. `event.degraded`). Field names follow
// the actual `PolicyDriftEntry` shape exported by Task 4.2 (previous_/current_,
// NOT old_/new_).

"use client";

import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CodeDiff } from "@/components/dashboard/code-diff";
import type { DriftEvent } from "@/components/dashboard/policies/policy-drift-ribbon.client";

interface Props {
  event: DriftEvent;
  open: boolean;
  onClose: () => void;
}

export function PolicyDriftDrawer({ event, open, onClose }: Props) {
  if (!open) return null;

  const hashOnly = event.degraded || !event.previous_body || !event.current_body;

  return (
    <div
      role="dialog"
      aria-label={`Policy drift on ${event.repository}`}
      aria-modal="true"
      className="fixed inset-y-0 right-0 z-50 flex w-full max-w-2xl flex-col gap-4 border-l bg-background p-6 shadow-2xl"
    >
      <header className="flex items-center justify-between">
        <div>
          <h2 className="text-base font-semibold">
            Policy diff — <code className="font-mono">{event.repository}</code>
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            <span className="font-mono">{event.previous_hash.slice(0, 8)}</span> →{" "}
            <span className="font-mono">{event.current_hash.slice(0, 8)}</span>
          </p>
        </div>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Close drift drawer"
          onClick={onClose}
        >
          <X aria-hidden="true" className="h-4 w-4" />
        </Button>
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
    </div>
  );
}
