'use client';

import { useDeferredValue, useEffect, useRef, useState } from 'react';
import { createTickerClient } from '@/lib/ticker/sse-client';

export type HeroMoneyTickerProps = {
  initialAtRiskDollars: number;
  streamUrl?: string;
};

const DOLLARS_FORMATTER = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 0,
});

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
        {DOLLARS_FORMATTER.format(deferred)}
      </span>
    </div>
  );
}
