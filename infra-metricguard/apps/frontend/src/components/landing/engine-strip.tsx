import { Boxes, Cpu, ShieldCheck, Terminal } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { SHARED_TRUST_NUMBERS as S } from '@/lib/marketing/trust-numbers';
import { ReceiptsTooltip } from '@/components/landing/receipts-tooltip.client';

// Band A — "The engine": the landing page's first stat band, ENGINE facts
// (capabilities). Mirrors the ProofStrip look (metallic-gradient numbers,
// vertical dividers, Lucide icon per label, radial backdrop) but carries the
// capability metrics; the OSS-corpus RESULTS live in the sibling Band B
// (`BenchmarkStrip`) directly below. ProofStrip itself stays the generic
// trust strip used elsewhere (e.g. pricing); this is landing-only.
//
// Source-of-truth for all values is `lib/marketing/trust-numbers.ts`.
// Server component (no client hooks) so it server-renders like ProofStrip.
//
// The measured-precision tile was withheld under the benchmark-claim hold;
// see WITHHELD_BENCHMARK_CLAIMS in `lib/marketing/trust-numbers.ts` for the
// rebind list. Restore the tile from there, not with an inline literal.
type Block = {
  value: string;
  label: string;
  Icon: LucideIcon;
  tooltip?: string;
};

const BLOCKS: ReadonlyArray<Block> = [
  { value: S.languages, label: 'Languages', Icon: Terminal },
  {
    value: S.platforms,
    label: 'Platforms',
    Icon: Boxes,
    tooltip: 'Observability backends, SDKs, agents and product-analytics tools detected from source.',
  },
  {
    value: S.rulesCount,
    label: 'Rules',
    Icon: ShieldCheck,
    tooltip: 'Deterministic rule inventory across Semgrep, DFA, and SSA-backed checks.',
  },
  { value: `${S.dfaEngines} DFA + ${S.ssaEngines} SSA`, label: 'Engines', Icon: Cpu },
];

export function EngineStrip() {
  return (
    <div
      role="complementary"
      aria-label="MetricGuard engine at a glance"
      className="w-full border-t border-white/5 bg-[radial-gradient(ellipse_at_center,_var(--tw-gradient-stops))] from-slate-900/50 to-transparent pb-8 pt-8"
    >
      <p
        data-testid="engine-strip-eyebrow"
        className="mb-5 text-center font-mono text-[11px] uppercase tracking-[0.28em] text-slate-500"
      >
        The engine
      </p>
      <div className="mx-auto flex max-w-6xl flex-col flex-wrap items-center justify-center gap-8 px-4 md:flex-row md:gap-0 md:divide-x md:divide-white/10 md:px-6">
        {BLOCKS.map(({ value, label, Icon, tooltip }) => {
          const valueSpan = (
            <span
              data-testid="engine-strip-value"
              className="bg-gradient-to-br from-white via-white to-slate-400 bg-clip-text text-xl font-extrabold tabular-nums text-transparent md:text-2xl"
            >
              {value}
            </span>
          );
          return (
            <div
              key={label}
              data-testid="engine-strip-token"
              className="flex flex-col items-center gap-1 md:px-8"
            >
              {tooltip ? (
                <ReceiptsTooltip content={tooltip}>{valueSpan}</ReceiptsTooltip>
              ) : (
                valueSpan
              )}
              <span
                data-testid="engine-strip-label"
                className="mt-1 flex items-center justify-center gap-1.5 text-xs uppercase tracking-widest text-slate-400"
              >
                <Icon aria-hidden="true" className="h-3 w-3" />
                {label}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
