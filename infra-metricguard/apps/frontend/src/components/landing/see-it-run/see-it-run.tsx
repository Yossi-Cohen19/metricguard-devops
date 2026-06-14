'use client';
import { SeeItRunPhaseContext } from './see-it-run-phase-context';
import { useSeeItRunPhase } from './see-it-run-phase-context';
import { CliBanner } from './cli-banner';
import { ActiveEnginesPanel } from './active-engines-panel';
import { FileDiscoveryPanel } from './file-discovery-panel';
import { ScanCompleteCard } from './scan-complete-card';
import { PolicyGateBanner } from './policy-gate-banner';
import { COMMAND } from './see-it-run-data';

// SeeItRun is a pure phase consumer. The sequence + provider live in
// <SeeItRunSection> so the hero "three surfaces" aside can subscribe
// to the same phase. With no provider the default context value
// (FINAL_PHASE) makes this render the completed scene — useful for
// isolated tests and snapshot/SSR fallbacks.
export function SeeItRun() {
  const phase = useSeeItRunPhase();
  return (
    <div
      data-testid="see-it-run"
      data-phase={phase}
      className="relative overflow-hidden rounded-xl border border-white/10 bg-[#0a0e14] p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]"
    >
      <p
        data-testid="see-it-run-caption"
        className="mb-2 text-[10px] uppercase tracking-widest text-muted-foreground/80"
      >
        Representative output from a real open-source scan.
      </p>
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
  );
}

// Re-export so callers that imported SeeItRunPhaseContext via this
// module's barrel still resolve. (Defensive — page.tsx imports it
// directly from the phase context module, but tests/snapshots may
// import via this surface.)
export { SeeItRunPhaseContext };
