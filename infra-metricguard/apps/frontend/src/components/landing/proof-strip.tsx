import { Fragment } from 'react';
import { SHARED_TRUST_NUMBERS as S } from '@/lib/marketing/trust-numbers';

const TOKENS = [
  `${S.languages} languages`,
  `${S.rulesCount} rules`,
  `${S.dfaEngines} DFA + ${S.ssaEngines} SSA engines`,
  `${S.precisionPercent} precision`,
  `validated with ${S.trapsCount} traps and ${S.ossRepos} OSS repos`,
] as const;

// Split a token on numeric sequences so we can emphasise the digits without
// touching the surrounding label. `'22 DFA + 5 SSA engines'` →
// ['', '22', ' DFA + ', '5', ' SSA engines'] — odd indices are digit runs.
const DIGIT_RE = /(\d[\d,.]*[+%]?)/g;

function colorizeDigits(tok: string) {
  const parts = tok.split(DIGIT_RE);
  return parts.map((part, i) =>
    i % 2 === 1 ? (
      <span key={i} className="font-semibold text-foreground">
        {part}
      </span>
    ) : (
      <Fragment key={i}>{part}</Fragment>
    ),
  );
}

export function ProofStrip() {
  return (
    <div
      role="complementary"
      aria-label="MetricGuard at a glance"
      className="flex h-14 w-full items-center justify-center gap-3 overflow-x-auto border-y border-border/40 bg-[var(--mg-bg)] px-4 font-mono text-[12px] tracking-tight text-muted-foreground"
    >
      {TOKENS.map((tok, i) => (
        <Fragment key={tok}>
          {i > 0 && (
            <span aria-hidden data-testid="proof-strip-sep" className="text-[color:rgb(var(--mg-info-rgb,99_179_237)/0.4)]">
              ·
            </span>
          )}
          <span data-testid="proof-strip-token" className="whitespace-nowrap">
            {colorizeDigits(tok)}
          </span>
        </Fragment>
      ))}
    </div>
  );
}
