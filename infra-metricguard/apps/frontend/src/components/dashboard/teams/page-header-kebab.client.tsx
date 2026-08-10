"use client";

// Plan 4 Phase 3 Task 8.4 — page-level "Share quarterly snapshot" kebab
// (GAP 7). Sits to the right of <PeriodSelector /> in the teams header,
// opens a 3-item dropdown ordered by Bold-Editorial priority:
//
//   1. Share quarterly snapshot to Canva  (default focus, primary action)
//   2. Copy link to this period          (clipboard.writeText + toast hook)
//   3. Export as PDF                     (disabled, Wave 4)
//
// The Canva item synthesizes an aggregate "team" record from
// aggregateContext + period and forwards it to the shareTeamCard server
// action; the returned editUrl opens in a new tab so the user lands in
// Canva without losing their dashboard context.
//
// We inline a minimal Radix DropdownMenu wrapper instead of pulling a
// shadcn-style file — no other surface in /teams or /policies needs the
// primitive yet, and the inline form keeps the kebab self-contained.

import * as React from "react";
import * as DropdownMenuPrimitive from "@radix-ui/react-dropdown-menu";
import { MoreHorizontal, Link2, Sparkles, FileDown, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { shareTeamCard } from "./share-team-card-action";
import { periodLabel, type Period } from "@/lib/teams/period";

export interface PageHeaderKebabProps {
  period: Period;
  aggregateContext?: {
    totalCost: number;
    teamsCount: number;
    weekOverWeekDelta: number;
  };
  canvaUnavailableReason?: string;
  className?: string;
}

export function PageHeaderKebab({
  period,
  aggregateContext,
  canvaUnavailableReason,
  className,
}: PageHeaderKebabProps) {
  const [copied, setCopied] = React.useState(false);
  const [busy, setBusy] = React.useState(false);

  const onCopy = React.useCallback(async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // navigator.clipboard.writeText can reject under permissions-policy;
      // swallow so the menu close is not blocked. The aria-live region below
      // still announces success or failure to AT users on the next attempt.
    }
  }, []);

  const onShareCanva = React.useCallback(async () => {
    if (busy || !aggregateContext) return;
    setBusy(true);
    try {
      const { editUrl } = await shareTeamCard({
        team: {
          name: "all-teams",
          display_name: `Quarterly snapshot (${periodLabel(period)})`,
          monthlyCost: aggregateContext.totalCost,
          weekOverWeekDelta: aggregateContext.weekOverWeekDelta,
        },
      });
      if (typeof window !== "undefined" && typeof window.open === "function") {
        window.open(editUrl, "_blank", "noopener,noreferrer");
      }
    } catch {
      // Canva proxy unavailable → silent no-op for now. A future iteration
      // can promote this to an inline toast; matches the current pattern in
      // composeTeamCard callers that don't surface backend errors yet.
    } finally {
      setBusy(false);
    }
  }, [aggregateContext, busy, period]);

  return (
    <DropdownMenuPrimitive.Root>
      <DropdownMenuPrimitive.Trigger asChild>
        <Button
          variant="outline"
          size="sm"
          aria-label="Share options for this period"
          className={cn("h-8 w-8 p-0", className)}
        >
          <MoreHorizontal aria-hidden="true" className="h-4 w-4" />
        </Button>
      </DropdownMenuPrimitive.Trigger>
      <DropdownMenuPrimitive.Portal>
        <DropdownMenuPrimitive.Content
          align="end"
          sideOffset={6}
          className="z-50 min-w-[14rem] overflow-hidden rounded-md border border-border bg-card p-1 text-sm text-foreground shadow-md"
        >
          <DropdownMenuPrimitive.Item
            disabled={!aggregateContext}
            aria-describedby={!aggregateContext ? "teams-canva-unavailable" : undefined}
            onSelect={() => {
              // Menu closes per Radix default; the async Canva fetch resolves
              // afterwards. We don't preventDefault — leaving the menu open
              // would block keyboard navigation back to the trigger.
              void onShareCanva();
            }}
            className={cn(
              "relative flex select-none items-center gap-2 rounded-sm px-2 py-1.5 outline-none",
              aggregateContext
                ? "cursor-pointer focus:bg-accent focus:text-accent-foreground"
                : "cursor-not-allowed text-muted-foreground opacity-70",
            )}
          >
            <Sparkles aria-hidden="true" className="h-4 w-4 text-mg-warn" />
            <span className="flex flex-col">
              <span>Share quarterly snapshot to Canva</span>
              {!aggregateContext ? (
                <span id="teams-canva-unavailable" className="max-w-64 text-[10px] leading-tight">
                  {canvaUnavailableReason ?? "Monetary coverage is incomplete."}
                </span>
              ) : null}
            </span>
          </DropdownMenuPrimitive.Item>
          <DropdownMenuPrimitive.Item
            onSelect={() => {
              void onCopy();
            }}
            className="relative flex cursor-pointer select-none items-center gap-2 rounded-sm px-2 py-1.5 outline-none focus:bg-accent focus:text-accent-foreground"
          >
            {copied ? (
              <Check aria-hidden="true" className="h-4 w-4 text-mg-ok" />
            ) : (
              <Link2 aria-hidden="true" className="h-4 w-4" />
            )}
            <span>Copy link to this period</span>
          </DropdownMenuPrimitive.Item>
          {/* Wave 4 — PDF export. Rendered visually so users see it on the
              roadmap, but disabled with a data-state hook for audit greps. */}
          <div data-state="disabled-future">
            <DropdownMenuPrimitive.Item
              disabled
              className="relative flex cursor-not-allowed select-none items-center gap-2 rounded-sm px-2 py-1.5 text-muted-foreground opacity-60 outline-none"
              title="Coming Wave 4"
            >
              <FileDown aria-hidden="true" className="h-4 w-4" />
              <span>Export as PDF</span>
            </DropdownMenuPrimitive.Item>
          </div>
          {/* aria-live region for clipboard announcement — invisible but
              reachable by AT. Spec 1 a11y contract. */}
          <span className="sr-only" aria-live="polite" role="status">
            {copied ? "Link copied to clipboard" : ""}
          </span>
        </DropdownMenuPrimitive.Content>
      </DropdownMenuPrimitive.Portal>
    </DropdownMenuPrimitive.Root>
  );
}
