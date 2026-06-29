import {
  ChevronRight,
  CircleDollarSign,
  FileCode2,
  FolderGit2,
  ScanSearch,
  ShieldAlert,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { SHARED_TRUST_NUMBERS as S } from '@/lib/marketing/trust-numbers';
import { ReceiptsTooltip } from '@/components/landing/receipts-tooltip.client';

// Band B — "The benchmark": the OSS-corpus scan funnel, read left→right —
//   scanned corpus → candidates raised → the few that are real → modeled cost.
// Sits directly below Band A (`ProofStrip`, the engine facts) in page.tsx.
//
// These are RESULTS, kept distinct from Band A's capability facts. All numbers
// come from `lib/marketing/trust-numbers.ts` (single source of truth). The $
// figure is MODELED at vendor list prices — the caption + tooltip keep that
// framing so it can't be read as a billed/guaranteed number.
//
// Server component (no client hooks) — mirrors ProofStrip so it server-renders.
// `data-testid="benchmark-strip-token"` blocks mirror the proof-strip testids.
type Block = {
  value: string;
  label: string;
  Icon: LucideIcon;
  /** Accent ramp for the number. "danger" = rose (the real threats),
   *  "cost" = amber (the money), default = metallic like Band A. */
  tone?: 'danger' | 'cost';
  tooltip?: string;
};

const VALUE_TONE: Record<NonNullable<Block['tone']> | 'default', string> = {
  default: 'from-white via-white to-slate-400',
  danger: 'from-rose-100 via-rose-200 to-rose-400',
  cost: 'from-amber-100 via-amber-200 to-amber-400',
};

const BLOCKS: ReadonlyArray<Block> = [
  { value: S.ossRepos,          label: 'OSS Repos scanned', Icon: FolderGit2 },
  { value: S.filesScanned,      label: 'Files',             Icon: FileCode2 },
  { value: S.candidatesAnalyzed, label: 'Candidates',       Icon: ScanSearch },
  { value: S.trueDangersFound,  label: 'TRUE_DANGER',       Icon: ShieldAlert, tone: 'danger' },
  {
    value: S.monthlyCostModeled,
    label: 'Modeled $ / mo',
    Icon: CircleDollarSign,
    tone: 'cost',
    tooltip: 'Modeled across all findings at vendor list prices — illustrative, not a billed figure.',
  },
];

export function BenchmarkStrip() {
  return (
    <div
      role="complementary"
      aria-label="MetricGuard benchmark results"
      className="w-full border-t border-white/5 bg-[radial-gradient(ellipse_at_center,_var(--tw-gradient-stops))] from-slate-900/40 to-transparent pb-9 pt-7"
    >
      <p
        data-testid="benchmark-strip-eyebrow"
        className="mb-5 text-center font-mono text-[11px] uppercase tracking-[0.28em] text-slate-500"
      >
        The benchmark
      </p>
      <div className="mx-auto flex max-w-6xl flex-col flex-wrap items-center justify-center gap-6 px-4 md:flex-row md:gap-0 md:px-6">
        {BLOCKS.map(({ value, label, Icon, tone, tooltip }, i) => {
          const valueSpan = (
            <span
              data-testid="benchmark-strip-value"
              className={`bg-gradient-to-br ${VALUE_TONE[tone ?? 'default']} bg-clip-text text-xl font-extrabold tabular-nums text-transparent md:text-2xl`}
            >
              {value}
            </span>
          );
          return (
            <div key={label} className="flex items-center md:gap-0">
              <div
                data-testid="benchmark-strip-token"
                className="flex flex-col items-center gap-1 md:px-7"
              >
                {tooltip ? (
                  <ReceiptsTooltip content={tooltip}>{valueSpan}</ReceiptsTooltip>
                ) : (
                  valueSpan
                )}
                <span
                  data-testid="benchmark-strip-label"
                  className={`mt-1 flex items-center justify-center gap-1.5 text-xs uppercase tracking-widest ${
                    tone === 'danger' ? 'text-rose-300/70' : 'text-slate-400'
                  }`}
                >
                  <Icon aria-hidden="true" className="h-3 w-3" />
                  {label}
                </span>
              </div>
              {i < BLOCKS.length - 1 && (
                <ChevronRight
                  aria-hidden="true"
                  data-testid="benchmark-strip-arrow"
                  className="hidden h-4 w-4 shrink-0 text-slate-600 md:block"
                />
              )}
            </div>
          );
        })}
      </div>
      <p className="mx-auto mt-5 max-w-3xl px-4 text-center text-[11px] leading-relaxed text-slate-500">
        {S.provenSafePercent} of candidates proven safe &amp; auto-suppressed — you review what's
        left. Cost modeled at vendor list prices; illustrative, not billed.
      </p>
    </div>
  );
}
