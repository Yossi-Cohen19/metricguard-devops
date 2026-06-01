import { SHARED_TRUST_NUMBERS } from '@/lib/marketing/trust-numbers';

/**
 * Thin monospaced proof strip used on landing + pricing.
 * RSC (no client JS). Single source of truth for the headline numbers.
 * Tokens are separated with a --mg-info middle-dot per Spec 1.
 */
export function TrustStrip({ className }: { className?: string }) {
  const tokens = [
    `${SHARED_TRUST_NUMBERS.languages} languages`,
    `${SHARED_TRUST_NUMBERS.rulesCount} rules`,
    `${SHARED_TRUST_NUMBERS.dfaEngines} DFA + ${SHARED_TRUST_NUMBERS.ssaEngines} SSA engines`,
    `${SHARED_TRUST_NUMBERS.precisionPercent} precision`,
    `${SHARED_TRUST_NUMBERS.ossRepos} OSS repos`,
    `${SHARED_TRUST_NUMBERS.trapsCount} traps`,
    `${SHARED_TRUST_NUMBERS.fpSuppressionPercent} FP suppression`,
  ];

  return (
    <section
      role="region"
      aria-label="MetricGuard scanner at a glance — trust metrics"
      data-mg-trust-strip
      className={[
        'flex flex-wrap items-center justify-center gap-x-3 gap-y-2',
        'h-14 px-4 text-xs md:text-sm',
        'font-mono text-muted-foreground',
        className ?? '',
      ].join(' ')}
    >
      {tokens.map((token, i) => (
        <span key={token} className="flex items-center gap-x-3">
          <span className="whitespace-nowrap">{token}</span>
          {i < tokens.length - 1 && (
            <span aria-hidden="true" className="text-blue-400/60">
              ·
            </span>
          )}
        </span>
      ))}
    </section>
  );
}
