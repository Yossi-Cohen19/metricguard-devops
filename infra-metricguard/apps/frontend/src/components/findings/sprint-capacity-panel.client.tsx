"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, TicketCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  DEFAULT_CAPACITY_HOURS,
  MAX_CAPACITY_HOURS,
  MIN_CAPACITY_HOURS,
  readCapacityHours,
  writeCapacityHours,
} from "@/lib/sprint-plan/capacity-storage";
import {
  capacityDensityBucket,
  isOverCapacity,
  type CapacityDensityBucket,
} from "@/lib/sprint-plan/capacity";
import type { CostCoverage } from "@/lib/findings/cost-state";
import { CostEstimateValue } from "@/components/findings/cost-estimate-value";

interface Props {
  selectedCount: number;
  selectedMinutes: number;
  selectedMonthlyCost: number;
  selectedCostCoverage?: CostCoverage;
  selectedIds: Set<string>;
  /**
   * Optional — when omitted (e.g., the /preview/findings public harness which
   * is a Server Component and cannot pass an event handler to a Client
   * Component child without tripping the Next 15 SC→CC restriction), the
   * "Create Jira Epic" affordance becomes a no-op. Real /findings still
   * wires it.
   */
  onCreateJiraEpic?: (selectedIds: Set<string>) => void;
}

const BUCKET_BG: Record<CapacityDensityBucket, string> = {
  0: "bg-muted",
  1: "bg-[var(--severity-density-1)]",
  2: "bg-[var(--severity-density-2)]",
  3: "bg-[var(--severity-density-3)]",
  4: "bg-[var(--severity-density-4)]",
};

function formatMinutes(min: number): string {
  if (min <= 0) return "0m";
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h === 0) return `${m}m`;
  return `${h}h ${m}m`;
}

export function SprintCapacityPanel({
  selectedCount,
  selectedMinutes,
  selectedMonthlyCost,
  selectedCostCoverage,
  selectedIds,
  onCreateJiraEpic,
}: Props) {
  // Hydration-safe: first render uses DEFAULT, then effect reads the stored value.
  const [capacityHours, setCapacityHours] = useState<number>(DEFAULT_CAPACITY_HOURS);
  useEffect(() => {
    setCapacityHours(readCapacityHours());
  }, []);

  const capacityMinutes = Math.round(capacityHours * 60);
  const over = isOverCapacity(selectedMinutes, capacityMinutes);
  const overflowMinutes = Math.max(0, selectedMinutes - capacityMinutes);
  const bucket = capacityDensityBucket(selectedMinutes, capacityMinutes);
  const fillPct = capacityMinutes > 0
    ? Math.min(100, Math.round((selectedMinutes / capacityMinutes) * 100))
    : 0;
  const fillClass = over ? "bg-[var(--mg-danger)]" : BUCKET_BG[bucket];
  const savingsCoverage = selectedCostCoverage ?? {
    knownTotal: 0,
    knownCount: 0,
    withheldCount: 0,
    unknownCount: selectedCount,
    totalCount: selectedCount,
  };

  return (
    <aside
      // Plan 4 Phase 2 Task 7.6 — populated-state audit harness selector.
      data-testid="sprint-capacity-panel"
      className="sticky top-6 w-full max-w-xs space-y-4 rounded-xl border border-border bg-card/60 p-5"
      aria-label="Sprint Plan capacity"
    >
      <header>
        <p className="text-xs uppercase tracking-wider text-muted-foreground">This sprint</p>
        <h2 className="text-base font-semibold mt-0.5">Capacity</h2>
      </header>

      <div className="space-y-2">
        <label
          htmlFor="sprint-capacity-hours"
          className="flex items-center justify-between text-xs text-muted-foreground"
        >
          <span>Capacity (hours)</span>
          <span className="text-[10px]">stored locally · v1</span>
        </label>
        <input
          id="sprint-capacity-hours"
          type="number"
          inputMode="decimal"
          step={0.5}
          min={MIN_CAPACITY_HOURS}
          max={MAX_CAPACITY_HOURS}
          value={Number.isFinite(capacityHours) ? capacityHours : ""}
          onChange={(e) => {
            const raw = e.target.value;
            if (raw === "") {
              setCapacityHours(Number.NaN);
              return;
            }
            const next = Number.parseFloat(raw);
            if (Number.isFinite(next)) setCapacityHours(next);
          }}
          onBlur={() => writeCapacityHours(capacityHours)}
          className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span>Selected</span>
          <span
            data-testid="sprint-capacity-selected-time"
            className="font-semibold tabular-nums text-foreground"
          >
            {formatMinutes(selectedMinutes)}
          </span>
        </div>
        <div
          role="progressbar"
          aria-label="Capacity used"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={fillPct}
          className="relative h-3 w-full overflow-hidden rounded-full bg-secondary"
        >
          <div
            className={cn(
              "h-full transition-[width] duration-200 ease-out motion-reduce:transition-none motion-reduce:duration-[0.01ms]",
              fillClass,
            )}
            style={{ width: `${fillPct}%` }}
          />
        </div>
        <p className="text-[10px] text-muted-foreground tabular-nums">
          {fillPct}% of {capacityHours}h
        </p>
      </div>

      {over && (
        <div
          data-testid="sprint-capacity-overflow-warning"
          role="alert"
          className="flex items-start gap-2 rounded-md border border-[var(--mg-danger)]/40 bg-[var(--mg-danger)]/10 p-2 text-xs text-[var(--mg-danger)]"
        >
          <AlertTriangle aria-hidden="true" className="h-3.5 w-3.5 mt-0.5 shrink-0" />
          <span>
            Over capacity by <span className="tabular-nums">{formatMinutes(overflowMinutes)}</span>
          </span>
        </div>
      )}

      <div className="space-y-1 border-t border-border pt-3">
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span>Savings if shipped</span>
          <CostEstimateValue
            formattedKnownValue={`$${selectedMonthlyCost.toLocaleString()}/mo`}
            coverage={savingsCoverage}
            testId="sprint-capacity-selected-savings"
            className="text-base font-bold tabular-nums text-[var(--mg-danger)]"
            unavailableClassName="text-muted-foreground"
          />
        </div>
        <p className="text-[10px] text-muted-foreground tabular-nums">
          {selectedCount} issue{selectedCount === 1 ? "" : "s"} selected
        </p>
      </div>

      <Button
        type="button"
        size="sm"
        className="w-full"
        disabled={selectedCount === 0}
        onClick={() => onCreateJiraEpic?.(selectedIds)}
      >
        <TicketCheck aria-hidden="true" className="h-3.5 w-3.5" />
        Create Jira epic with {selectedCount} item{selectedCount === 1 ? "" : "s"}
      </Button>
    </aside>
  );
}
