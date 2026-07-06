'use client';
import { useId, useState } from 'react';
import { ChevronUp, PlayCircle } from 'lucide-react';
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
  const [expanded, setExpanded] = useState(false);
  const panelId = useId();
  const phase = useSeeItRunPhase();
  const toggleLabel = expanded ? 'Hide' : 'Click here to see the scanner in action';
  return (
    <div data-testid="see-it-run-reveal" className="relative">
      <button
        type="button"
        data-testid="see-it-run-toggle"
        aria-expanded={expanded}
        aria-controls={panelId}
        onClick={() => setExpanded((value) => !value)}
        className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-emerald-400/30 bg-emerald-400/10 px-5 py-4 text-sm font-semibold text-emerald-100 shadow-[0_14px_50px_rgba(16,185,129,0.12)] transition-colors hover:border-emerald-300/50 hover:bg-emerald-400/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300/70"
      >
        {expanded ? (
          <ChevronUp aria-hidden="true" className="h-4 w-4 shrink-0" />
        ) : (
          <PlayCircle aria-hidden="true" className="h-4 w-4 shrink-0" />
        )}
        <span>{toggleLabel}</span>
      </button>

      <div
        id={panelId}
        aria-hidden={!expanded}
        data-expanded={expanded}
        className={`grid transition-[grid-template-rows,opacity,margin-top] duration-500 ease-out ${
          expanded ? 'mt-4 grid-rows-[1fr] opacity-100' : 'mt-0 grid-rows-[0fr] opacity-0'
        }`}
      >
        <div className="min-h-0 overflow-hidden">
          {expanded && (
            <div
              data-testid="see-it-run"
              data-phase={phase}
              className="relative overflow-hidden rounded-xl border border-white/10 bg-[#0a0e14] p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]"
            >
              <p
                data-testid="see-it-run-caption"
                className="mb-2 text-[10px] uppercase tracking-widest text-slate-400"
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
          )}
        </div>
      </div>
    </div>
  );
}

// Re-export so callers that imported SeeItRunPhaseContext via this
// module's barrel still resolve. (Defensive — page.tsx imports it
// directly from the phase context module, but tests/snapshots may
// import via this surface.)
export { SeeItRunPhaseContext };
