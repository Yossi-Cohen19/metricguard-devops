'use client';

import { useEffect, useState } from 'react';
import { formatCurrency } from '@/lib/format/currency';

export type HeroCostMath = {
  /** Series-emitting user population (e.g. 1_400_000). */
  users: number;
  /** Per-series monthly cost in USD (e.g. 0.006). */
  perSeries: number;
  /** Total monthly cost in USD (e.g. 8_400). */
  total: number;
};

export function HeroCostPanel({ amount, math }: { amount: number; math?: HeroCostMath }) {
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
        {formatCurrency(amount)}
      </div>
      <p className="mt-2 text-sm text-muted-foreground">per month at Datadog list price</p>
      {/* Plan 4 Phase 3 Inc 5 Task 5.4 (GAP 8) — cost-math line under the
          dollar amount. Defeats the "is this number real?" objection by
          showing the multiplication that produced the headline number.
          U+00D7 multiplication sign is intentional — typographically correct
          vs ASCII 'x'. */}
      {math && (
        <div
          data-testid="hero-cost-math"
          className="mt-3 font-mono text-xs text-muted-foreground"
        >
          ~{(math.users / 1_000_000).toFixed(1)}M users{' '}
          <span aria-label="multiplied by">×</span>{' '}
          ${math.perSeries.toFixed(3)}/series/mo = {formatCurrency(math.total)}
        </div>
      )}
    </aside>
  );
}
