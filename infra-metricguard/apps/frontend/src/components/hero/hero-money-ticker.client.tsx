'use client';

import { useDeferredValue, useEffect, useRef, useState } from 'react';
import { createTickerClient } from '@/lib/ticker/sse-client';
import { formatCurrency } from '@/lib/format/currency';

export type HeroMoneyTickerProps = {
  initialAtRiskDollars: number;
  streamUrl?: string;
};

/**
 * Hero "money at risk" ticker — client island.
 *
 * Streams over SSE from {@link createTickerClient} and renders the latest
 * dollar value with the cinematic-D accent.  We use {@link useDeferredValue}
 * to keep reconciliation off the INP-critical path on rapid ticks (Spec §9.3).
 *
 * Spec §10 risk 2 escape hatch — if `useDeferredValue` ever proves
 * insufficient under bursty traffic, the imperative DOM fallback is to drop
 * the `deferred` indirection and write directly into `amountRef.current`
 * from `onTick` (skipping React reconciliation for the dollar string only).
 * The ref is kept attached for exactly that swap.
 */
export function HeroMoneyTicker({
  initialAtRiskDollars,
  streamUrl = '/api/ticker/stream',
}: HeroMoneyTickerProps) {
  const [value, setValue] = useState(initialAtRiskDollars);
  const deferred = useDeferredValue(value);
  const amountRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    const client = createTickerClient({
      url: streamUrl,
      onTick: (ev) => { setValue(ev.atRiskDollars); },
    });
    client.start();
    return () => client.stop();
  }, [streamUrl]);

  return (
    <div className="flex items-center gap-3" data-testid="hero-money-ticker">
      <span
        data-testid="hero-money-ticker-live-dot"
        className="inline-block h-2 w-2 rounded-full bg-mg-danger-glow animate-[mg-live-dot_1.6s_ease-in-out_infinite]"
        aria-hidden="true"
      />
      <span role="status" aria-live="polite" aria-label="Live ticker streaming" className="sr-only">
        Live ticker streaming
      </span>
      <span
        ref={amountRef}
        data-testid="hero-money-ticker-amount"
        className="text-mg-danger-glow font-black tabular-nums [text-shadow:0_0_24px_hsl(var(--mg-danger-glow)/0.55)]"
      >
        {formatCurrency(deferred)}
      </span>
    </div>
  );
}

/**
 * Plan 4 Phase 3 Inc 5 Task 5.3 (GAP 9) — top-right floating money chip on
 * the landing hero. Wraps {@link HeroMoneyTicker} in the canonical pill
 * frame (border + glass background + at-risk eyebrow + ↑ trend indicator)
 * so the live SSE-driven ticker is visually anchored to the hero artwork.
 *
 * Replaces the static chip shipped in Inc 1 Task 1.8 (still satisfies the
 * `[data-testid="hero-money-chip"]` selector). When SSE is unavailable the
 * initial-amount prop is shown by `HeroMoneyTicker` as a stable fallback.
 */
export function HeroMoneyTickerChip({
  initialAtRiskDollars,
  streamUrl,
}: HeroMoneyTickerProps) {
  return (
    <div
      data-testid="hero-money-chip"
      className="pointer-events-none absolute right-4 top-4 z-10 md:right-8 md:top-8"
    >
      <span className="inline-flex items-center gap-2 rounded-full border border-[var(--mg-danger)]/30 bg-card/80 px-3 py-1.5 font-mono text-[11px] backdrop-blur">
        <span className="uppercase tracking-wider text-muted-foreground">at risk</span>
        <HeroMoneyTicker initialAtRiskDollars={initialAtRiskDollars} streamUrl={streamUrl} />
        <span aria-hidden className="text-[var(--mg-danger)]">↑</span>
      </span>
    </div>
  );
}
