'use client';
import { useEffect, useState } from 'react';
import { SeeItRunPhaseContext } from './see-it-run-phase-context';
import { useSeeItRunSequence } from './use-see-it-run-sequence';
import { CliBanner } from './cli-banner';
import { ActiveEnginesPanel } from './active-engines-panel';
import { FileDiscoveryPanel } from './file-discovery-panel';
import { ScanCompleteCard } from './scan-complete-card';
import { PolicyGateBanner } from './policy-gate-banner';
import { COMMAND } from './see-it-run-data';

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

export function SeeItRun({ forceReducedMotion }: { forceReducedMotion?: boolean }) {
  const reducedMotion = usePrefersReducedMotion(forceReducedMotion);
  const { phase } = useSeeItRunSequence({ reducedMotion });
  return (
    <SeeItRunPhaseContext.Provider value={phase}>
      <div
        data-testid="see-it-run"
        data-phase={phase}
        className="relative overflow-hidden rounded-xl border border-white/10 bg-[#0a0e14] p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]"
      >
        <div className="mb-3 font-mono text-xs text-emerald-400/80">$ {COMMAND}</div>
        <div className="space-y-3">
          <CliBanner />
          <div className="grid gap-3 md:grid-cols-2">
            <ActiveEnginesPanel revealed={phase >= 1} />
            <FileDiscoveryPanel filled={phase >= 2} />
          </div>
          {phase >= 4 && <ScanCompleteCard classified={phase >= 4} />}
          <PolicyGateBanner shown={phase >= 5} />
        </div>
      </div>
    </SeeItRunPhaseContext.Provider>
  );
}
