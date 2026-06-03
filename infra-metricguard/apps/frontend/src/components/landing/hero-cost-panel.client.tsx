'use client';

import { useEffect, useState } from 'react';

const USD_WHOLE = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 0,
});

export function HeroCostPanel({ amount }: { amount: number }) {
  const [glow, setGlow] = useState(false);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    setGlow(true);
  }, []);
  return (
    <aside
      data-testid="hero-cost-panel"
      className="mt-8 rounded-2xl border border-border bg-card/40 p-6 md:p-7"
    >
      <p className="text-xs font-medium uppercase tracking-[0.18em] text-muted-foreground">
        Estimated cost
      </p>
      <div
        data-testid="hero-cost-amount"
        className={`mt-2 hero-cost-amount--display ${glow ? 'hero-dollar-glow-fire' : ''}`}
      >
        {USD_WHOLE.format(amount)}
      </div>
      <p className="mt-2 text-sm text-muted-foreground">per month at Datadog list price</p>
    </aside>
  );
}
