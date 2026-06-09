import { SHARED_TRUST_NUMBERS as S } from '@/lib/marketing/trust-numbers';

// Premium "metrics row" — 5 stacked-block items (number above muted label)
// in a centered flex container with a faint top border to ground the hero.
// Replaces the prior inline "22 languages · 2,063 rules · …" single line.
//
// Per Yossi's spec (2026-06-09):
//   1. Languages          ← S.languages
//   2. Rules              ← S.rulesCount
//   3. Engines            ← `${S.dfaEngines} DFA + ${S.ssaEngines} SSA`
//   4. Precision          ← S.precisionPercent
//   5. OSS Repos Validated← S.ossRepos  (trap-count moved to SEO metadata
//                                        only; the visible strip stays
//                                        focused on five headline metrics)
//
// Each block keeps `data-testid="proof-strip-token"` for compatibility with
// the existing landing-hero-integration assertion that counts 5 tokens.
const BLOCKS: ReadonlyArray<{ value: string; label: string }> = [
  { value: S.languages, label: 'Languages' },
  { value: S.rulesCount, label: 'Rules' },
  { value: `${S.dfaEngines} DFA + ${S.ssaEngines} SSA`, label: 'Engines' },
  { value: S.precisionPercent, label: 'Precision' },
  { value: S.ossRepos, label: 'OSS Repos Validated' },
];

export function ProofStrip() {
  return (
    <div
      role="complementary"
      aria-label="MetricGuard at a glance"
      className="w-full border-t border-white/5 bg-[var(--mg-bg)] pt-8 pb-8"
    >
      <div className="mx-auto flex max-w-6xl flex-wrap items-end justify-center gap-x-8 gap-y-6 px-4 md:gap-x-12 md:px-6">
        {BLOCKS.map((b) => (
          <div
            key={b.label}
            data-testid="proof-strip-token"
            className="flex flex-col items-center gap-1"
          >
            <span className="text-lg font-bold tabular-nums text-white md:text-xl">
              {b.value}
            </span>
            <span className="text-xs uppercase tracking-wider text-slate-400">
              {b.label}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
