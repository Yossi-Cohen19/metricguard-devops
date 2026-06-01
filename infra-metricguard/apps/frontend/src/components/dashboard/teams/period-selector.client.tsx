"use client";

import * as React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { parsePeriod, PERIODS, periodLabel } from "@/lib/teams/period";

export function PeriodSelector() {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const current = parsePeriod(sp?.get("period") ?? null);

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
    <ToggleGroup type="single" value={current} onValueChange={handleChange} aria-label="Reporting period">
      {PERIODS.map((p) => (
        <ToggleGroupItem key={p} value={p} aria-label={periodLabel(p)}>
          {periodLabel(p)}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
