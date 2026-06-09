'use client';

import { motion } from 'motion/react';
import { ChevronRight } from 'lucide-react';
import { DURATION, EASE } from '@/lib/motion';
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
        <span className="rounded-sm bg-[var(--mg-danger)]/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-[var(--mg-danger)]">
          CRITICAL
        </span>
      </div>

      <ol className="space-y-1.5">
        {sample.taintHops.map((hop) => (
          <li key={hop.role} className="flex items-start gap-2 font-mono text-[11px]">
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
        ))}
      </ol>

      <div className="border-t border-border/40 pt-3">
        <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
          Estimated cost
        </p>
        <p className="mt-0.5 font-mono text-base text-foreground tabular-nums">
          ${sample.dollarEstimate.toLocaleString('en-US')}/mo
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
