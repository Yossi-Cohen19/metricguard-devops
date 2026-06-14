"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import * as SliderPrimitive from "@radix-ui/react-slider";
import {
  ROI_SNAPSHOT_DEFAULTS,
  ROI_SNAPSHOT_LIMITS,
  type RoiSnapshotInput,
  estimateMonthlySavings,
} from "@/lib/marketing/roi";
import { emitMarketingEvent } from "@/lib/marketing/analytics";
import { useCountUp } from "@/lib/motion/use-count-up";

const DEBOUNCE_MS = 120;

const FORMATTER = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});

const INT_FMT = new Intl.NumberFormat("en-US");

type FieldName = keyof RoiSnapshotInput;

// motion/react's useReducedMotion only reads the OS-level media query; it does
// not see `?snapshot=true`, which the OG/Playwright pipelines append to force
// final-state renders. useSyncExternalStore gives us a SYNCHRONOUS, hydration-
// safe read so the snapshot value is correct on the very first client paint —
// not deferred to a useEffect (which would let the count-up render $0 first).
// Codex M1B follow-up: the prior useEffect-based detector failed the
// "final at first paint" contract; reads via useSyncExternalStore now match
// what Playwright captures.
const NOOP_SUBSCRIBE = () => () => {};
function readSnapshotFromUrl(): boolean {
  return new URLSearchParams(window.location.search).get("snapshot") === "true";
}
function useSnapshotMode(): boolean {
  return useSyncExternalStore(
    NOOP_SUBSCRIBE,
    readSnapshotFromUrl,
    () => false,
  );
}

export interface RoiSnapshotProps {
  defaults?: RoiSnapshotInput;
}

export function RoiSnapshot({ defaults = ROI_SNAPSHOT_DEFAULTS }: RoiSnapshotProps) {
  const [values, setValues] = useState<RoiSnapshotInput>(defaults);
  const lastTrackedField = useRef<FieldName | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const savings = useMemo(() => estimateMonthlySavings(values), [values]);
  const snapshotMode = useSnapshotMode();
  // useCountUp is called unconditionally to honor the Rules of Hooks; its
  // result is ignored when snapshotMode is true. The hook's own internal
  // useReducedMotion via motion/react still catches OS-level reduced motion;
  // the snapshot-query path additionally catches ?snapshot=true.
  const animated = useCountUp(savings, { durationMs: 800 });
  const displayed = snapshotMode ? savings : animated;

  // §4.7 honesty: density strip is purely visual. Bars scale with the
  // services slider (8–48 range), opacity scales with current spend.
  const barCount = Math.min(48, Math.max(8, values.services));
  const barOpacity = Math.min(
    0.9,
    Math.max(0.25, 0.25 + (values.currentSpendUSD / 250_000) * 0.65),
  );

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
    <div className="grid gap-8 rounded-2xl border border-white/10 bg-card/40 p-6 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] md:grid-cols-2 md:items-center md:gap-10 md:p-8">
      <div className="flex flex-col gap-6">
        {/* 2026-06-09 — Team size slider removed. estimateMonthlySavings only
            reads currentSpendUSD and services, so surfacing a teamSize input
            misled visitors into thinking it moved the dollar number. The two
            sliders below match the caption verbatim ("current spend and
            service count"). */}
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
      <div className="flex flex-col items-start gap-3 md:items-end">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/70">
          Estimated MetricGuard ROI / month
        </span>
        <span
          data-testid="roi-savings-output"
          className="bg-gradient-to-r from-slate-200 via-emerald-200 to-emerald-400 bg-clip-text text-5xl font-extrabold tabular-nums text-transparent md:text-6xl"
          aria-live="polite"
        >
          {FORMATTER.format(displayed)}
        </span>
        <div
          data-testid="roi-density-strip"
          aria-hidden="true"
          className="flex h-6 w-full max-w-xs items-end gap-[2px] md:justify-end"
        >
          {Array.from({ length: barCount }, (_, i) => (
            <span
              key={i}
              style={{ opacity: barOpacity }}
              className="block h-full w-[3px] rounded-sm bg-gradient-to-t from-emerald-500/60 to-emerald-300"
            />
          ))}
        </div>
        <Link
          href="/docs#roi-methodology"
          className="text-xs text-muted-foreground underline-offset-4 hover:underline"
        >
          How is this calculated?
        </Link>
        <p className="max-w-xs text-left text-xs leading-relaxed text-muted-foreground/70 md:text-right">
          Estimate based on current spend and service count. Enterprise replaces heuristics with opt-in live vendor telemetry.
        </p>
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
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-sm font-medium text-foreground">{label}</span>
        <span className="font-mono text-xs tabular-nums text-muted-foreground">
          {label}: {format.format(value)}
        </span>
      </div>
      <EmeraldSlider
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

// Local emerald-themed slider built on Radix primitives. Kept inside the ROI
// component so the shared `<Slider>` in `@/components/ui/slider` (used by
// settings, capacity planner, etc.) is not touched and other pages keep
// their existing blue affordance.
function EmeraldSlider({
  "aria-label": ariaLabel,
  ...props
}: React.ComponentPropsWithoutRef<typeof SliderPrimitive.Root>) {
  return (
    <SliderPrimitive.Root
      {...props}
      aria-label={ariaLabel}
      className="relative flex w-full touch-none select-none items-center"
    >
      <SliderPrimitive.Track className="relative h-1.5 w-full grow overflow-hidden rounded-full bg-white/[0.06] shadow-[inset_0_1px_0_rgba(0,0,0,0.3)]">
        <SliderPrimitive.Range className="absolute h-full bg-gradient-to-r from-emerald-400 to-cyan-400" />
      </SliderPrimitive.Track>
      <SliderPrimitive.Thumb
        aria-label={ariaLabel}
        className="block h-4 w-4 rounded-full border border-emerald-200/40 bg-emerald-300 shadow-[0_0_0_3px_rgba(16,185,129,0.12),0_1px_2px_rgba(0,0,0,0.4)] ring-offset-background transition-all hover:bg-emerald-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/50 focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50"
      />
    </SliderPrimitive.Root>
  );
}
