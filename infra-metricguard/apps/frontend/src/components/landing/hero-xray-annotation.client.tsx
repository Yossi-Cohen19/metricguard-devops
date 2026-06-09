'use client';

import { useState } from 'react';
import { motion } from 'motion/react';
import { ChevronRight } from 'lucide-react';
import { DURATION, EASE } from '@/lib/motion';
import type { XraySample } from '@/lib/marketing/xray-samples';

const HOP_LABEL: Record<XraySample['taintHops'][number]['role'], string> = {
  source: 'SOURCE',
  param: 'PARAM',
  sink: 'SINK',
};

export function HeroXrayAnnotation({ sample }: { sample: XraySample }) {
  const [whyOpen, setWhyOpen] = useState(false);
  const [fixOpen, setFixOpen] = useState(false);

  return (
    <motion.aside
      key={sample.language}
      initial={{ opacity: 0, x: 12 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ duration: DURATION.base, ease: EASE.outQuart }}
      className="absolute right-3 top-3 bottom-3 flex w-80 flex-col rounded-xl border border-border/60 bg-[#0d1117]/95 p-4 text-xs shadow-xl backdrop-blur-sm"
      aria-label="Finding annotation"
    >
      <div className="flex items-center justify-between">
        <span className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
          Rule{' '}
          <span className="text-[var(--mg-info)]">{sample.ruleId}</span>
        </span>
        <span className="rounded-sm bg-[var(--mg-danger)]/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-[var(--mg-danger)]">
          CRITICAL
        </span>
      </div>

      <ol className="mt-3 space-y-1.5">
        {sample.taintHops.map((hop) => (
          <li key={hop.role} className="flex items-start gap-2 font-mono text-[11px]">
            <span className="w-12 shrink-0 font-semibold uppercase tracking-wider text-muted-foreground">
              {HOP_LABEL[hop.role]}
            </span>
            <code className="break-all text-foreground">{hop.symbol}</code>
          </li>
        ))}
      </ol>

      <div className="mt-3 border-t border-border/40 pt-3">
        <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
          Estimated cost
        </p>
        <p className="mt-0.5 font-mono text-base text-foreground tabular-nums">
          ${sample.dollarEstimate.toLocaleString('en-US')}/mo
        </p>
        <p className="text-[10px] text-muted-foreground">
          at {sample.vendor} list price
        </p>
      </div>

      {/* Scrollable expansion area — keeps the annotation card height bounded
          inside the X-Ray panel so long whyRisky / remediation text never
          spills past the wrapper's overflow-hidden boundary. */}
      <div className="mt-3 min-h-0 flex-1 overflow-y-auto">
        <button
          type="button"
          onClick={() => setWhyOpen((v) => !v)}
          className="flex w-full items-center justify-between rounded-md border border-border/40 px-2 py-1.5 text-[11px] text-muted-foreground hover:text-foreground"
          aria-expanded={whyOpen}
        >
          <span>Why is this risky?</span>
          <ChevronRight
            aria-hidden="true"
            className={`h-3 w-3 transition-transform ${whyOpen ? 'rotate-90' : ''}`}
          />
        </button>
        {whyOpen && (
          <p
            data-testid="xray-why-risky-body"
            className="mt-2 text-[11px] leading-relaxed text-muted-foreground"
          >
            {sample.whyRisky}
          </p>
        )}

        <button
          type="button"
          onClick={() => setFixOpen((v) => !v)}
          className="mt-2 flex w-full items-center justify-between rounded-md border border-emerald-500/30 bg-emerald-500/5 px-2 py-1.5 text-[11px] text-emerald-300 hover:bg-emerald-500/10"
          aria-expanded={fixOpen}
          data-testid="xray-remediation-toggle"
        >
          <span>Remediation — bound the label</span>
          <ChevronRight
            aria-hidden="true"
            className={`h-3 w-3 transition-transform ${fixOpen ? 'rotate-90' : ''}`}
          />
        </button>
        {fixOpen && (
          <div
            data-testid="xray-remediation-body"
            className="mt-2 space-y-1.5 rounded-md border border-emerald-500/20 bg-emerald-500/[0.03] p-2 font-mono text-[10.5px]"
          >
            <div className="overflow-x-auto whitespace-pre">
              <span
                aria-label="Replace this line"
                className="mr-1 select-none text-[var(--mg-danger)]"
              >
                -
              </span>
              <code className="text-[var(--mg-danger)]">
                {sample.remediation.codeBefore}
              </code>
            </div>
            <div className="overflow-x-auto whitespace-pre">
              <span
                aria-label="With this line"
                className="mr-1 select-none text-emerald-400"
              >
                +
              </span>
              <code className="text-emerald-300">
                {sample.remediation.codeAfter}
              </code>
            </div>
            <p className="mt-1.5 border-t border-emerald-500/15 pt-1.5 text-[10.5px] leading-relaxed text-muted-foreground">
              {sample.remediation.explanation}
            </p>
          </div>
        )}
      </div>

      <div
        data-testid="xray-ssa-pill"
        className="mt-2 flex max-w-full items-center gap-2 overflow-x-auto rounded-full border border-border/60 bg-card/60 px-3 py-1 font-mono text-[10px] text-muted-foreground"
      >
        <span className="shrink-0 text-[var(--mg-info)]">[SSA]</span>
        <span className="shrink-0 whitespace-nowrap">{sample.taintHops[0].symbol}</span>
        <span aria-hidden className="shrink-0">→</span>
        <span className="shrink-0 whitespace-nowrap">{sample.taintHops[1].symbol}</span>
        <span aria-hidden className="shrink-0">→</span>
        <span className="shrink-0 whitespace-nowrap text-[var(--mg-danger)]">
          {sample.taintHops[2].symbol}
        </span>
      </div>
    </motion.aside>
  );
}
