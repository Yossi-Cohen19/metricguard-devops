"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { Slider } from "@/components/ui/slider";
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

const INT_FMT = new Intl.NumberFormat("en-US");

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

  function update(field: FieldName, next: number) {
    if (!Number.isFinite(next)) return;
    lastTrackedField.current = field;
    setValues((prev) => ({ ...prev, [field]: next }));
  }

  return (
    <div className="grid gap-7 rounded-2xl border border-border bg-card/40 p-6 md:grid-cols-2 md:items-center">
      <div className="flex flex-col gap-6">
        <SliderRow
          label="Team size"
          value={values.teamSize}
          format={INT_FMT}
          limits={ROI_SNAPSHOT_LIMITS.teamSize}
          onChange={(v) => update("teamSize", v)}
        />
        <SliderRow
          label="Monthly observability spend"
          value={values.currentSpendUSD}
          format={FORMATTER}
          limits={ROI_SNAPSHOT_LIMITS.currentSpendUSD}
          onChange={(v) => update("currentSpendUSD", v)}
        />
        <SliderRow
          label="# services"
          value={values.services}
          format={INT_FMT}
          limits={ROI_SNAPSHOT_LIMITS.services}
          onChange={(v) => update("services", v)}
        />
      </div>
      <div className="flex flex-col items-start gap-2 md:items-end">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/70">
          Estimated MetricGuard ROI / month
        </span>
        <span
          data-testid="roi-savings-output"
          className="text-4xl font-bold tabular-nums text-foreground"
          aria-live="polite"
        >
          {FORMATTER.format(savings)}
        </span>
        <Link
          href="/docs#roi-methodology"
          className="text-xs text-muted-foreground underline-offset-4 hover:underline"
        >
          How is this calculated?
        </Link>
      </div>
    </div>
  );
}

function SliderRow({
  label,
  value,
  format,
  limits,
  onChange,
}: {
  label: string;
  value: number;
  format: Intl.NumberFormat;
  limits: { min: number; max: number; step: number };
  onChange: (v: number) => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between">
        <span className="text-sm font-medium text-foreground">{label}</span>
        <span className="font-mono text-sm tabular-nums text-muted-foreground">
          {label}: {format.format(value)}
        </span>
      </div>
      <Slider
        aria-label={label}
        value={[value]}
        min={limits.min}
        max={limits.max}
        step={limits.step}
        onValueChange={(v) => onChange(v[0] ?? value)}
      />
    </div>
  );
}
