'use client';

import { motion } from 'motion/react';
import { ChevronRight, ShieldCheck } from 'lucide-react';
import { DURATION, EASE } from '@/lib/motion';
import {
  useXrayPhase,
  useXrayReducedMotion,
} from '@/components/landing/hero-xray/xray-trace-context';
import { XRAY_PROOF_ENGINE } from '@/components/landing/hero-xray/proof-engine';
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
}

export function HeroXrayAnnotation({ sample, activeOverlay, onOpenOverlay }: Props) {
  const phase = useXrayPhase();
  const reducedMotion = useXrayReducedMotion();
  const critical = phase === 'critical_lit';
  const unsafeRevealed = phase !== 'idle';
  const outcomeRevealed = phase === 'critical_lit' || phase === 'cost_counted';
  const impactRevealed = phase === 'cost_counted';
  const revealStyle = reducedMotion ? { transitionDuration: '0ms' } : undefined;
  const proofEngine = XRAY_PROOF_ENGINE[sample.language];

  return (
    <motion.aside
      key={sample.language}
      initial={reducedMotion ? false : { opacity: 0, x: 12 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ duration: reducedMotion ? 0 : DURATION.base, ease: EASE.outQuart }}
      className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-[#0d1117]/95 text-xs motion-reduce:!translate-x-0 motion-reduce:!opacity-100 motion-reduce:!transition-none"
      aria-label="Finding annotation"
    >
      <div className="shrink-0 space-y-2 p-3 pb-2" data-testid="xray-annotation-header">
        <div
          className="invisible space-y-1.5 opacity-0 transition-opacity data-[revealed=true]:visible data-[revealed=true]:opacity-100 motion-reduce:!visible motion-reduce:!opacity-100"
          data-testid="xray-annotation-outcome"
          data-trace-state={phase}
          data-revealed={outcomeRevealed ? 'true' : 'false'}
          style={revealStyle}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
              Rule:{' '}
              <span className="text-sky-300">{sample.ruleId}</span>
            </span>
            <motion.span
              data-testid="hero-xray-critical-badge"
              data-trace-state={phase}
              className="rounded-sm bg-red-400/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-red-300"
              animate={critical && !reducedMotion ? { scale: [1, 1.06, 1] } : { scale: 1 }}
              transition={{ duration: reducedMotion ? 0 : 0.18, ease: EASE.outQuart }}
            >
              CRITICAL
            </motion.span>
          </div>
          <div className="flex items-center justify-end gap-2">
            <span
              data-testid="xray-cardinality-class"
              className="rounded-sm border border-red-300/30 bg-red-400/10 px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase tracking-wider text-red-300"
            >
              Unbounded
            </span>
          </div>
        </div>

        <div
          data-testid="xray-proof-engine"
          className="flex items-center gap-1.5 rounded-md border border-sky-400/25 bg-sky-400/[0.06] px-2 py-1 text-sky-300"
        >
          <ShieldCheck aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
          <span className="font-mono text-[10px] font-semibold uppercase tracking-wider">
            Static trace
          </span>
          <span className="truncate font-mono text-[10px] text-slate-300">
            {' · '}{proofEngine}
          </span>
        </div>

        <div
          aria-label="Qualified impact context"
          className="invisible space-y-0.5 border-t border-border/40 pt-1.5 text-slate-300 opacity-0 transition-opacity data-[revealed=true]:visible data-[revealed=true]:opacity-100 motion-reduce:!visible motion-reduce:!opacity-100"
          data-testid="xray-annotation-impact"
          data-trace-state={phase}
          data-revealed={impactRevealed ? 'true' : 'false'}
          style={revealStyle}
        >
          <p className="font-mono text-[9px] uppercase tracking-wider text-muted-foreground">
            Cost basis
          </p>
          <p
            data-testid="hero-xray-cost"
            aria-live="polite"
            className="font-mono text-[11px] leading-snug text-foreground"
          >
            {sample.platform}
          </p>
          <p className="text-[9px] leading-snug text-muted-foreground">
            Conservative pricing context
          </p>
          <p data-testid="xray-cost-basis" className="text-[9px] leading-snug text-slate-300">
            {sample.costLine}
          </p>
        </div>
      </div>

      <div
        className="min-h-0 flex-1 space-y-3 overflow-y-auto overflow-x-hidden border-t border-border/40 p-3 pt-2 opacity-100 transition-opacity data-[revealed=false]:opacity-50"
        data-testid="xray-annotation-scroll"
        data-trace-state={phase}
        data-revealed={unsafeRevealed ? 'true' : 'false'}
        style={revealStyle}
      >
        <div className="flex flex-col gap-2">
          <button
            type="button"
            onClick={() => onOpenOverlay(activeOverlay === 'why' ? null : 'why')}
            className={`flex w-full items-center justify-between rounded-md border px-2 py-1.5 text-[11px] transition-colors ${
              activeOverlay === 'why'
                ? 'border-sky-400/60 bg-sky-400/10 text-foreground'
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
        </div>

        <div className="flex items-center justify-between">
          <span className="font-mono text-[9px] uppercase tracking-[0.18em] text-muted-foreground">
            Taint trace
          </span>
        </div>

        <ol className="space-y-1.5">
          {sample.taintHops.map((hop) => {
            const isActive =
              (hop.role === 'source' && phase === 'pulse_source') ||
              (hop.role === 'param' && phase === 'pulse_param') ||
              (hop.role === 'sink' && phase === 'pulse_sink');
            const isSink = hop.role === 'sink';
            return (
              <li
                key={hop.role}
                data-testid={`hero-xray-hop-${hop.role}`}
                data-trace-state={phase}
                data-trace-active={isActive ? 'true' : 'false'}
                className={`flex items-start gap-2 rounded-md px-1 font-mono text-[11px] transition-all duration-200 ${
                  isSink
                    ? 'data-[trace-active=true]:bg-red-500/10 data-[trace-active=true]:ring-1 data-[trace-active=true]:ring-red-400/60'
                    : 'data-[trace-active=true]:bg-sky-400/10 data-[trace-active=true]:ring-1 data-[trace-active=true]:ring-sky-400/60'
                }`}
                style={revealStyle}
              >
                <span
                  className={`w-12 shrink-0 pt-px font-semibold uppercase tracking-wider ${
                    isSink ? 'text-red-300' : 'text-sky-300'
                  }`}
                >
                  {HOP_LABEL[hop.role]}
                </span>
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <code
                    className={`whitespace-normal break-words leading-relaxed ${
                      isSink ? 'text-red-300' : 'text-sky-100'
                    }`}
                  >
                    {hop.symbol}
                  </code>
                  <span className="truncate text-[9px] tabular-nums text-slate-400">
                    {hop.file}:{hop.line}
                  </span>
                </span>
              </li>
            );
          })}
        </ol>
      </div>
    </motion.aside>
  );
}
