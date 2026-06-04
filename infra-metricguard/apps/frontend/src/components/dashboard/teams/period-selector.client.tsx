"use client";

import * as React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { m, useReducedMotion } from "motion/react";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { parsePeriod, PERIODS, periodLabel } from "@/lib/teams/period";
import { SPRING } from "@/lib/motion";

// Plan 4 Phase 3 Task 8.3 — Bold-Editorial contrast + animated pill + mobile
// scroll. Non-active tabs bumped to text-foreground/70 (was muted-foreground
// which dropped to ~3:1 contrast on the card background); active tab gets a
// 1px mg-warn underline. The pill (`layoutId="period-pill"`) animates between
// active items via motion's shared-layout transition with SPRING.snappy; the
// reduced-motion branch renders a static background pill so the selected
// state is still visually distinct. Mobile <640px renders as a horizontal
// snap-scroll row to avoid the cramped 4-column wrap that visually merged
// "This Week" and "This Quarter" in QA screenshots.

export function PeriodSelector() {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const current = parsePeriod(sp?.get("period") ?? null);
  const reduce = useReducedMotion();

  const handleChange = React.useCallback(
    (value: string) => {
      if (!value) return; // Radix toggle-off — ignore so we don't clobber URL with ?period=
      const next = parsePeriod(value);
      if (next === current) return;
      const params = new URLSearchParams(sp?.toString() ?? "");
      params.set("period", next);
      router.push(`${pathname}?${params.toString()}`, { scroll: false });
    },
    [current, pathname, router, sp],
  );

  return (
    <div className="flex gap-2 overflow-x-auto snap-x sm:overflow-visible -mx-2 px-2">
      <ToggleGroup
        type="single"
        value={current}
        onValueChange={handleChange}
        aria-label="Reporting period"
        className="flex gap-1"
      >
        {PERIODS.map((p) => (
          <ToggleGroupItem
            key={p}
            value={p}
            aria-label={periodLabel(p)}
            className="relative text-foreground/70 data-[state=on]:text-foreground data-[state=on]:border-b data-[state=on]:border-mg-warn transition-colors snap-start"
          >
            {current === p ? (
              reduce ? (
                <span
                  data-testid="period-pill"
                  aria-hidden="true"
                  className="absolute inset-0 -z-10 rounded-md bg-muted/40"
                />
              ) : (
                <m.span
                  data-testid="period-pill"
                  layoutId="period-pill"
                  aria-hidden="true"
                  className="absolute inset-0 -z-10 rounded-md bg-muted/40"
                  transition={SPRING.snappy}
                />
              )
            ) : null}
            <span className="relative z-10">{periodLabel(p)}</span>
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  );
}
