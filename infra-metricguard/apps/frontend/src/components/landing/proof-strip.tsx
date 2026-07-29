import { Boxes, Cpu, ShieldCheck, Terminal } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { SHARED_TRUST_NUMBERS as S } from '@/lib/marketing/trust-numbers';
import { ReceiptsTooltip } from '@/components/landing/receipts-tooltip.client';

// Premium "metrics row" — 5 stacked-block items with:
//   - metallic gradient numbers (from-white via-white to-slate-400)
//   - subtle vertical dividers between items on desktop (divide-x divide-white/10)
//   - a Lucide icon per label (Languages → Terminal · Rules → ShieldCheck · …)
//   - a faint radial-gradient backdrop grounding the strip under the hero band.
//
// Source-of-truth for all values stays in `lib/marketing/trust-numbers.ts`.
// The trap-count (20,000+) moved to SEO metadata only — the visible strip
// keeps the headline capability metrics.
//
// The strip carries four tokens. The measured-precision tile and the
// validated-OSS-repo-count tile were withheld under the benchmark-claim
// hold; see WITHHELD_BENCHMARK_CLAIMS in `lib/marketing/trust-numbers.ts`
// for the rebind list. Restore both tiles there, not inline here.
type Block = {
  value: string;
  label: string;
  Icon: LucideIcon;
  /** Optional hover/focus tooltip — used only on the numbers whose
   *  receipts the user listed in the 2026-06-09 polish pass. */
  tooltip?: string;
};

const BLOCKS: ReadonlyArray<Block> = [
  { value: S.languages,                                       label: 'Languages', Icon: Terminal },
  {
    value: S.rulesCount,
    label: 'Rules',
    Icon: ShieldCheck,
    tooltip: 'Deterministic rule inventory across Semgrep, DFA, and SSA-backed checks.',
  },
  { value: `${S.dfaEngines} DFA + ${S.ssaEngines} SSA`,       label: 'Engines',   Icon: Cpu },
  {
    value: S.platforms,
    label: 'Platforms',
    Icon: Boxes,
    tooltip: 'Observability backends, SDKs, agents and product-analytics tools detected from source.',
  },
];

export function ProofStrip() {
  return (
    <section
      aria-label="MetricGuard proof metrics"
      className="w-full border-t border-white/5 bg-[radial-gradient(ellipse_at_center,_var(--tw-gradient-stops))] from-slate-900/50 to-transparent pb-8 pt-8"
    >
      <div className="mx-auto flex max-w-6xl flex-col flex-wrap items-center justify-center gap-8 px-4 md:flex-row md:gap-0 md:divide-x md:divide-white/10 md:px-6">
        {BLOCKS.map(({ value, label, Icon, tooltip }) => {
          const valueSpan = (
            <span
              data-testid="proof-strip-value"
              className="bg-gradient-to-br from-white via-white to-slate-400 bg-clip-text text-xl font-extrabold tabular-nums text-transparent md:text-2xl"
            >
              {value}
            </span>
          );
          return (
            <div
              key={label}
              data-testid="proof-strip-token"
              className="flex flex-col items-center gap-1 md:px-8"
            >
              {tooltip ? (
                <ReceiptsTooltip content={tooltip}>{valueSpan}</ReceiptsTooltip>
              ) : (
                valueSpan
              )}
              <span
                data-testid="proof-strip-label"
                className="mt-1 flex items-center justify-center gap-1.5 text-xs uppercase tracking-widest text-slate-400"
              >
                <Icon aria-hidden="true" className="h-3 w-3" />
                {label}
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
}
