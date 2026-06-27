'use client';

import type { RefObject } from 'react';
import { motion } from 'motion/react';
import { ChevronRight } from 'lucide-react';
import { DURATION, EASE } from '@/lib/motion';
import { useCountUp } from '@/lib/motion/use-count-up';
import { useXrayPhase, useXrayReducedMotion } from '@/components/landing/hero-xray/xray-trace-context';
import type { XraySample } from '@/lib/marketing/xray-samples';
import type { XrayOverlaySection } from '@/components/landing/hero-xray.client';

const HOP_LABEL: Record<XraySample['taintHops'][number]['role'], string> = {
  source: 'SOURCE',
  param: 'PARAM',
  sink: 'SINK',
};

interface Props {
  sample: XraySample;
  /** Currently-open overlay (parent-owned). When set, the matching toggle
   *  here is highlighted; clicking the toggle again calls onOpenOverlay(null)
   *  to close. */
  activeOverlay: XrayOverlaySection;
  onOpenOverlay: (section: XrayOverlaySection) => void;
  /** Ref the parent attaches to the sink-hop element so the trace connector
   *  knows the line's geometry. */
  sinkRef?: RefObject<HTMLElement | null>;
}

export function HeroXrayAnnotation({ sample, activeOverlay, onOpenOverlay, sinkRef }: Props) {
  const phase = useXrayPhase();
  const reducedMotion = useXrayReducedMotion();
  // useCountUp is called unconditionally for Rules of Hooks; result is ignored
  // under reduced-motion or before the phase reaches cost_counted.
  const animatedCost = useCountUp(sample.dollarEstimate, { durationMs: 800 });
  const displayedCost = reducedMotion
    ? sample.dollarEstimate
    : phase === 'cost_counted'
      ? animatedCost
      : 0;
  const critical = phase === 'critical_lit';
  return (
    <motion.aside
      key={sample.language}
      initial={{ opacity: 0, x: 12 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ duration: DURATION.base, ease: EASE.outQuart }}
      className="flex h-full min-w-0 flex-col gap-3 overflow-y-auto bg-[#0d1117]/95 p-4 text-xs"
      aria-label="Finding annotation"
    >
      <div className="flex items-center justify-between">
        <span className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
          Rule:{' '}
          <span className="text-[var(--mg-info)]">{sample.ruleId}</span>
        </span>
        <motion.span
          data-testid="hero-xray-critical-badge"
          data-trace-state={phase}
          className="rounded-sm bg-[var(--mg-danger)]/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-[var(--mg-danger)]"
          animate={critical ? { scale: [1, 1.06, 1] } : { scale: 1 }}
          transition={{ duration: 0.18, ease: EASE.outQuart }}
        >
          CRITICAL
        </motion.span>
      </div>

      <ol className="space-y-1.5">
        {sample.taintHops.map((hop) => {
          const isActive =
            (hop.role === 'source' && phase === 'pulse_source') ||
            (hop.role === 'param' && phase === 'pulse_param') ||
            (hop.role === 'sink' && phase === 'pulse_sink');
          return (
            <li
              key={hop.role}
              data-testid={`hero-xray-hop-${hop.role}`}
              data-trace-state={phase}
              data-trace-active={isActive ? 'true' : 'false'}
              ref={hop.role === 'sink' ? (sinkRef as RefObject<HTMLLIElement | null>) : undefined}
              className="flex items-start gap-2 rounded-md px-1 font-mono text-[11px] transition-all duration-200 data-[trace-active=true]:bg-red-500/10 data-[trace-active=true]:ring-1 data-[trace-active=true]:ring-red-400/60"
            >
              <span className="w-12 shrink-0 font-semibold uppercase tracking-wider text-muted-foreground">
                {HOP_LABEL[hop.role]}
              </span>
              <code
                className={
                  hop.role === 'sink'
                    ? 'break-all text-red-300'
                    : 'break-all text-foreground'
                }
              >
                {hop.symbol}
              </code>
            </li>
          );
        })}
      </ol>

      <div className="border-t border-border/40 pt-3">
        <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
          Estimated cost
        </p>
        <p
          data-testid="hero-xray-cost"
          aria-live="polite"
          className="mt-0.5 font-mono text-base text-foreground tabular-nums"
        >
          ${displayedCost.toLocaleString('en-US')}/mo
        </p>
        <p className="text-[10px] text-muted-foreground">
          at {sample.vendor} list price
        </p>
        {sample.costBasis && (
          <p
            data-testid="xray-cost-basis"
            className="mt-1 text-[10px] leading-relaxed text-muted-foreground/80"
          >
            {sample.costBasis}
          </p>
        )}
      </div>

      {/* Why-is-this-risky toggle — opens an overlay panel covering the full
          IDE area so the body has room to breathe (the annotation column
          itself is too narrow). */}
      <button
        type="button"
        onClick={() => onOpenOverlay(activeOverlay === 'why' ? null : 'why')}
        className={`flex w-full items-center justify-between rounded-md border px-2 py-1.5 text-[11px] transition-colors ${
          activeOverlay === 'why'
            ? 'border-[var(--mg-info)]/60 bg-[var(--mg-info)]/10 text-foreground'
            : 'border-border/40 text-muted-foreground hover:text-foreground'
        }`}
        aria-expanded={activeOverlay === 'why'}
        aria-controls="xray-overlay-why"
        data-testid="xray-why-risky-toggle"
      >
        <span>Why is this risky?</span>
        <ChevronRight
          aria-hidden="true"
          className={`h-3 w-3 transition-transform ${activeOverlay === 'why' ? 'rotate-90' : ''}`}
        />
      </button>

      <button
        type="button"
        onClick={() => onOpenOverlay(activeOverlay === 'fix' ? null : 'fix')}
        className={`flex w-full items-center justify-between rounded-md border px-2 py-1.5 text-[11px] transition-colors ${
          activeOverlay === 'fix'
            ? 'border-emerald-500/60 bg-emerald-500/10 text-emerald-200'
            : 'border-emerald-500/30 bg-emerald-500/5 text-emerald-300 hover:bg-emerald-500/10'
        }`}
        aria-expanded={activeOverlay === 'fix'}
        aria-controls="xray-overlay-fix"
        data-testid="xray-remediation-toggle"
      >
        <span>Remediation — bound the label</span>
        <ChevronRight
          aria-hidden="true"
          className={`h-3 w-3 transition-transform ${activeOverlay === 'fix' ? 'rotate-90' : ''}`}
        />
      </button>

      <div
        data-testid="xray-ssa-pill"
        className="mt-auto flex max-w-full items-center gap-2 overflow-x-auto rounded-full border border-border/60 bg-card/60 px-3 py-1 font-mono text-[10px] text-muted-foreground"
      >
        <span className="shrink-0 text-[var(--mg-info)]">[SSA]</span>
        <span className="shrink-0 whitespace-nowrap">{sample.taintHops[0].symbol}</span>
        <span aria-hidden className="shrink-0">→</span>
        <span className="shrink-0 whitespace-nowrap">{sample.taintHops[1].symbol}</span>
        <span aria-hidden className="shrink-0">→</span>
        <span className="shrink-0 whitespace-nowrap text-red-300">
          {sample.taintHops[2].symbol}
        </span>
      </div>
    </motion.aside>
  );
}
