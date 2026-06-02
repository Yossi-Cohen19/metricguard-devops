'use client';

import { useEffect, useState } from 'react';
import { emitMarketingEvent } from '@/lib/marketing/analytics';

export function HeroDollarGlow({ children }: { children: React.ReactNode }) {
  const [shouldGlow, setShouldGlow] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce) return;
    setShouldGlow(true);
    emitMarketingEvent('hero_dollar_glow_fired', {});
  }, []);

  return (
    <span
      className={shouldGlow ? 'hero-dollar-glow-fire text-[var(--mg-danger)]' : 'text-[var(--mg-danger)]'}
      data-testid="hero-dollar-glow"
    >
      {children}
    </span>
  );
}
