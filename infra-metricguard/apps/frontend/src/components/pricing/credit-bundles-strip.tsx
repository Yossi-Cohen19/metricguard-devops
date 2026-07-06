import Link from 'next/link';
import { CREDIT_BUNDLES, CREDIT_MIN_PER_SCAN } from '@/lib/pricing';
import { cn } from '@/lib/utils';

export function CreditBundlesStrip() {
  return (
    <section
      aria-labelledby="credit-bundles-heading"
      className="mx-auto w-full max-w-6xl px-4 py-16 md:py-20"
    >
      <div className="mb-6">
        <p className="text-xs font-medium uppercase tracking-[0.18em] text-[color:var(--mg-danger)]/80">
          Credits never expire
        </p>
        <h2
          id="credit-bundles-heading"
          className="mt-2 text-3xl font-bold tracking-tight md:text-4xl"
        >
          {`Buy in bulk. Scale per-scan down to $${CREDIT_MIN_PER_SCAN}.`}
        </h2>
      </div>
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-5">
        {CREDIT_BUNDLES.map((b) => (
          <li key={b.size}>
            <Link
              href={`/sign-up?plan=payg&bundle=${b.size}`}
              data-testid={`credit-bundle-pill-${b.size}`}
              className={cn(
                'bundle-pill-glow group flex flex-col items-start gap-1 rounded-xl border border-border bg-card p-4',
                'transition-shadow duration-200',
              )}
            >
              <span
                data-testid="credit-bundle-pill"
                className="text-xs font-medium uppercase tracking-wider text-muted-foreground"
              >
                {b.label}
              </span>
              <span className="font-mono tabular-nums text-2xl font-semibold">{b.perScan}</span>
              <span className="text-xs text-muted-foreground">per scan</span>
              {b.discount && (
                <span className="mt-1 rounded-full bg-[color:var(--mg-ok)]/15 px-2 py-0.5 text-[10px] font-medium text-[color:var(--mg-ok)]">
                  {b.discount}
                </span>
              )}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
