'use client';

import { useEffect, useState } from 'react';
import { TRAP_SNIPPETS } from '@/lib/marketing/trap-snippets';

export function DetectionCoverageShowcase({ intervalMs = 4000 }: { intervalMs?: number }) {
  const [i, setI] = useState(0);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const t = setInterval(() => setI((x) => (x + 1) % TRAP_SNIPPETS.length), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  const s = TRAP_SNIPPETS[i];
  return (
    <section
      aria-labelledby="detection-coverage-heading"
      className="mx-auto max-w-5xl px-4 py-16 md:px-6 md:py-20"
    >
      <h2
        id="detection-coverage-heading"
        className="text-3xl font-bold tracking-tight md:text-4xl"
      >
        Live Detection Examples
      </h2>
      <p className="mt-2 text-sm text-muted-foreground md:text-base">
        22 languages · 1,984 rules · {TRAP_SNIPPETS.length}+ live examples
      </p>
      <div className="mt-8 rounded-2xl border border-border bg-card p-6 md:p-8">
        <div className="mb-3 flex items-center justify-between font-mono text-xs text-muted-foreground">
          <span>
            {s.language} · {s.ruleId}
          </span>
          <span data-testid="coverage-pointer">
            {i + 1}/{TRAP_SNIPPETS.length}
          </span>
        </div>
        <pre
          data-testid="coverage-snippet"
          className="overflow-x-auto whitespace-pre-wrap font-mono text-sm text-foreground"
        >
          {s.code}
        </pre>
        <div className="mt-3 text-sm text-[var(--mg-warn)]">{s.oneLineExplanation}</div>
      </div>
    </section>
  );
}
