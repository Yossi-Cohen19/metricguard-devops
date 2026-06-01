"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ROI_SNAPSHOT_DEFAULTS,
  ROI_SNAPSHOT_LIMITS,
  type RoiSnapshotInput,
  estimateMonthlySavings,
} from "@/lib/marketing/roi";
import { emitMarketingEvent } from "@/lib/marketing/analytics";

const DEBOUNCE_MS = 120;

const FORMATTER = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});

type FieldName = keyof RoiSnapshotInput;

export interface RoiSnapshotProps {
  defaults?: RoiSnapshotInput;
}

export function RoiSnapshot({ defaults = ROI_SNAPSHOT_DEFAULTS }: RoiSnapshotProps) {
  const [values, setValues] = useState<RoiSnapshotInput>(defaults);
  const lastTrackedField = useRef<FieldName | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const savings = useMemo(() => estimateMonthlySavings(values), [values]);

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (!lastTrackedField.current) return;
    const field = lastTrackedField.current;
    debounceRef.current = setTimeout(() => {
      emitMarketingEvent("roi_snapshot_input_change", { input: field, value: values[field] });
      lastTrackedField.current = null;
    }, DEBOUNCE_MS);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [values]);

  function update(field: FieldName, raw: string) {
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return;
    lastTrackedField.current = field;
    setValues((prev) => ({ ...prev, [field]: parsed }));
  }

  return (
    <div className="grid gap-6 rounded-2xl border border-border bg-card/40 p-6 md:grid-cols-[1fr_1fr_1fr_auto] md:items-end">
      <NumberInput id="roi-team-size" label="Team size" value={values.teamSize} limits={ROI_SNAPSHOT_LIMITS.teamSize} onChange={(v) => update("teamSize", v)} />
      <NumberInput id="roi-current-spend" label="Monthly observability spend (USD)" value={values.currentSpendUSD} limits={ROI_SNAPSHOT_LIMITS.currentSpendUSD} onChange={(v) => update("currentSpendUSD", v)} />
      <NumberInput id="roi-services" label="# services" value={values.services} limits={ROI_SNAPSHOT_LIMITS.services} onChange={(v) => update("services", v)} />
      <div className="flex flex-col gap-1">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/70">
          Estimated MetricGuard ROI / month
        </span>
        <span
          data-testid="roi-savings-output"
          className="text-3xl font-bold tabular-nums text-foreground"
          aria-live="polite"
        >
          {FORMATTER.format(savings)}
        </span>
        <Link href="/docs#roi-methodology" className="text-xs text-muted-foreground underline-offset-4 hover:underline">
          How is this calculated?
        </Link>
      </div>
    </div>
  );
}

function NumberInput({
  id,
  label,
  value,
  limits,
  onChange,
}: {
  id: string;
  label: string;
  value: number;
  limits: { min: number; max: number; step: number };
  onChange: (raw: string) => void;
}) {
  return (
    <label htmlFor={id} className="flex flex-col gap-2 text-sm">
      <span className="font-medium text-foreground">{label}</span>
      <input
        id={id}
        type="number"
        min={limits.min}
        max={limits.max}
        step={limits.step}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-10 rounded-md border border-border bg-background px-3 font-mono text-sm tabular-nums"
      />
    </label>
  );
}
