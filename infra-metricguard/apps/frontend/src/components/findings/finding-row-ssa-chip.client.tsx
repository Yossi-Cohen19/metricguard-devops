"use client";

import { classifierSignalKey } from "@/lib/findings/trace-labels";

/**
 * SSA-validation chip — surfaced on TRUE_DANGER findings whose SSA stage
 * (Go SSA, TS SSA, C# Roslyn, Java JDT, Python in-process) produced a
 * non-empty ssa_sink. Single source of truth for SSA-evidence rendering;
 * also imported by the Teams detail drawer (spec §3.1).
 *
 * Token contract: --mg-danger ONLY. The glow variant of the danger token
 * is Overview-hero-only and the CI grep gate forbids it outside
 * components/hero/ (see scripts/check-danger-glow-scope.sh).
 */
export function FindingRowSSAChip({
  classification,
  ssaSink,
  engineName,
}: {
  classification?: string;
  ssaSink?: string;
  engineName?: string;
}) {
  if (classifierSignalKey(classification) !== 'TRUE_DANGER') return null;
  if (!ssaSink) return null;

  const tooltip = `Validated by ${engineName ?? 'engine'} SSA — ${ssaSink}`;

  return (
    <span
      data-testid="ssa-chip"
      title={tooltip}
      aria-label={tooltip}
      className="ml-1.5 inline-flex h-4 items-center rounded-sm border px-1 font-mono text-[9px] font-semibold uppercase leading-none tracking-wider"
      style={{
        color: 'var(--mg-danger)',
        borderColor: 'var(--mg-danger)',
        backgroundColor: 'color-mix(in srgb, var(--mg-danger) 12%, transparent)',
      }}
    >
      SSA
    </span>
  );
}
