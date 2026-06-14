'use client';
import { useEffect, useState, type ReactNode } from 'react';
import { SeeItRunPhaseContext, SeeItRunReducedMotionContext } from './see-it-run-phase-context';
import { useSeeItRunSequence } from './use-see-it-run-sequence';

function usePrefersReducedMotion(force?: boolean): boolean {
  const [reduced, setReduced] = useState(!!force);
  useEffect(() => {
    if (force) return;
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const snapshot = new URLSearchParams(window.location.search).get('snapshot') === 'true';
    setReduced(mq.matches || snapshot);
  }, [force]);
  return reduced;
}

// Owns the sequence + provider so siblings (SeeItRun + ThreeSurfacesAside)
// share one phase. Pure pass-through DOM-wise — children render exactly
// where they're placed; the grid layout from page.tsx is preserved.
export function SeeItRunSection({
  children,
  forceReducedMotion,
}: {
  children: ReactNode;
  forceReducedMotion?: boolean;
}) {
  const reducedMotion = usePrefersReducedMotion(forceReducedMotion);
  const { phase } = useSeeItRunSequence({ reducedMotion });
  return (
    <SeeItRunReducedMotionContext.Provider value={reducedMotion}>
      <SeeItRunPhaseContext.Provider value={phase}>{children}</SeeItRunPhaseContext.Provider>
    </SeeItRunReducedMotionContext.Provider>
  );
}
