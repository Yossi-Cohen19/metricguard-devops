'use client';

// 2026-06-09 — replaced the break-even calculator (repos × scansPerPR × 22
// working days × per-scan price vs Enterprise monthly) with the cardinality-risk variant used on
// the landing page. The break-even calc surfaced an engineers slider that
// the math never consumed, which leaked the same honesty failure as the
// landing teamSize slider. It also primed the Enterprise price as the centerpiece, which
// pulled focus away from what Enterprise actually delivers (live telemetry,
// compliance evidence, private deployment).
//
// The replacement reuses the shared estimateMonthlySavings heuristic so the
// two surfaces stay in lock-step.

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as SliderPrimitive from '@radix-ui/react-slider';
import {
  ROI_SNAPSHOT_DEFAULTS,
  ROI_SNAPSHOT_LIMITS,
  type RoiSnapshotInput,
  estimateMonthlySavings,
} from '@/lib/marketing/roi';
import { emitMarketingEvent } from '@/lib/marketing/analytics';

const DEBOUNCE_MS = 120;

const FORMATTER = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 0,
});

const INT_FMT = new Intl.NumberFormat('en-US');

type FieldName = keyof RoiSnapshotInput;

export interface RoiCalculatorProps {
  defaults?: RoiSnapshotInput;
}

export function RoiCalculator({ defaults = ROI_SNAPSHOT_DEFAULTS }: RoiCalculatorProps = {}) {
  const [values, setValues] = useState<RoiSnapshotInput>(defaults);
  const lastTrackedField = useRef<FieldName | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const savings = useMemo(() => estimateMonthlySavings(values), [values]);

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (!lastTrackedField.current) return;
    const field = lastTrackedField.current;
    debounceRef.current = setTimeout(() => {
      emitMarketingEvent('roi_snapshot_input_change', {
        input: field,
        value: values[field],
        surface: 'pricing',
      });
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
    <section
      id="roi-calculator"
      aria-labelledby="roi-calc-heading"
      className="mx-auto w-full max-w-6xl px-4 py-20"
    >
      <div className="mb-8 max-w-3xl">
        <h2
          id="roi-calc-heading"
          className="text-balance text-3xl font-semibold tracking-tight md:text-4xl"
        >
          Estimate your monthly cardinality risk.
        </h2>
        <p className="mt-3 text-sm text-muted-foreground md:text-base">
          Adjust spend and service count to model preventable observability
          waste. No sign-up required.
        </p>
      </div>

      <div className="grid gap-8 rounded-2xl border border-white/10 bg-card/40 p-6 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] md:grid-cols-2 md:items-center md:gap-10 md:p-8">
        <div className="flex flex-col gap-6">
          <SliderRow
            label="Monthly observability spend"
            value={values.currentSpendUSD}
            format={FORMATTER}
            limits={ROI_SNAPSHOT_LIMITS.currentSpendUSD}
            onChange={(v) => update('currentSpendUSD', v)}
          />
          <SliderRow
            label="# services"
            value={values.services}
            format={INT_FMT}
            limits={ROI_SNAPSHOT_LIMITS.services}
            onChange={(v) => update('services', v)}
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
            {FORMATTER.format(savings)}
          </span>
          <Link
            href="/docs#roi-methodology"
            className="text-xs text-muted-foreground underline-offset-4 hover:underline"
          >
            How is this calculated?
          </Link>
          <p className="max-w-xs text-left text-xs leading-relaxed text-muted-foreground/70 md:text-right">
            Heuristic estimate based on current spend and service count.
            Enterprise can enrich findings with opt-in live vendor telemetry.
          </p>
        </div>
      </div>
    </section>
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

// Local emerald-themed slider built on Radix primitives so the shared
// <Slider> in @/components/ui/slider stays untouched and other surfaces
// keep their existing affordance.
function EmeraldSlider({
  'aria-label': ariaLabel,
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
