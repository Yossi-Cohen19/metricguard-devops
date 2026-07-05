'use client';

import { Fragment, type RefObject } from 'react';
import { motion } from 'motion/react';
import { ChevronRight, ShieldCheck } from 'lucide-react';
import { DURATION, EASE } from '@/lib/motion';
import { useXrayPhase } from '@/components/landing/hero-xray/xray-trace-context';
import type { XraySample } from '@/lib/marketing/xray-samples';
import type { XrayOverlaySection } from '@/components/landing/hero-xray.client';

const HOP_LABEL: Record<XraySample['taintHops'][number]['role'], string> = {
  source: 'SOURCE',
  param: 'PARAM',
  sink: 'SINK',
};

// The deterministic analyzer family behind each language example. The landing
// page keeps this copy conservative: the approved Stage 1.6 matrix is a
// marketing example set, not a scan artifact with per-row validated_by fields.
const PROOF_ENGINE: Record<XraySample['language'], string> = {
  go: 'Go analyzer',
  ts: 'TypeScript analyzer',
  js: 'JavaScript analyzer',
  java: 'Java analyzer',
  cs: 'C# analyzer',
  py: 'Python analyzer',
  rs: 'Rust analyzer',
  rb: 'Ruby analyzer',
  php: 'PHP analyzer',
  cpp: 'C++ analyzer',
  scala: 'Scala analyzer',
  swift: 'Swift analyzer',
  dart: 'Dart analyzer',
  ex: 'Elixir analyzer',
  lua: 'Lua analyzer',
  kt: 'Kotlin analyzer',
  groovy: 'Groovy analyzer',
  hcl: 'HCL analyzer',
  sh: 'Shell analyzer',
  sql: 'SQL analyzer',
  json: 'JSON scanner',
  yaml: 'YAML scanner',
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
  const critical = phase === 'critical_lit';
  const proofEngine = PROOF_ENGINE[sample.language];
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
          <span className="text-sky-300">{sample.ruleId}</span>
        </span>
        <motion.span
          data-testid="hero-xray-critical-badge"
          data-trace-state={phase}
          className="rounded-sm bg-red-400/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-red-300"
          animate={critical ? { scale: [1, 1.06, 1] } : { scale: 1 }}
          transition={{ duration: 0.18, ease: EASE.outQuart }}
        >
          CRITICAL
        </motion.span>
      </div>

      {/* Primary actions pinned to the top so they're reachable without
          scrolling the annotation column. */}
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

      {/* Deterministic-proof trust badge — which engine proved this, not an LLM. */}
      <div
        data-testid="xray-proof-engine"
        className="flex items-center gap-1.5 rounded-md border border-emerald-500/25 bg-emerald-500/[0.06] px-2 py-1"
      >
        <ShieldCheck aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
        <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-emerald-300">
          Static trace
        </span>
        <span className="font-mono text-[10px] text-muted-foreground">· {proofEngine}</span>
      </div>

      {/* Taint trace header + cardinality verdict on the leaked label. */}
      <div className="flex items-center justify-between">
        <span className="font-mono text-[9px] uppercase tracking-[0.18em] text-muted-foreground">
          Taint trace
        </span>
        <span
          data-testid="xray-cardinality-class"
          className="rounded-sm border border-red-300/30 bg-red-400/10 px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase tracking-wider text-red-300"
        >
          Unbounded
        </span>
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
              <span className="w-12 shrink-0 pt-px font-semibold uppercase tracking-wider text-muted-foreground">
                {HOP_LABEL[hop.role]}
              </span>
              {/* Symbol + file:line stacked in a column so the location line
                  never competes with the symbol for row width. */}
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <code
                  className={`whitespace-normal break-words leading-relaxed ${
                    hop.role === 'sink' ? 'text-red-300' : 'text-foreground'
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

      <div className="border-t border-border/40 pt-3">
        <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
          Cost basis
        </p>
        <p
          data-testid="hero-xray-cost"
          aria-live="polite"
          className="mt-0.5 font-mono text-sm leading-snug text-foreground"
        >
          {sample.platform}
        </p>
        <p className="text-[10px] text-muted-foreground">Conservative pricing context</p>
        <p
          data-testid="xray-cost-basis"
          className="mt-1 text-[10px] leading-relaxed text-slate-300"
        >
          {sample.costLine}
        </p>
      </div>

      <div
        data-testid="xray-ssa-pill"
        className="mt-auto flex max-w-full items-center gap-2 overflow-x-auto rounded-full border border-border/60 bg-card/60 px-3 py-1 font-mono text-[10px] text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
        tabIndex={0}
        aria-label="Trace summary"
      >
        <span className="shrink-0 text-sky-300">[TRACE]</span>
        {sample.taintHops.map((hop, index) => (
          <Fragment key={`${hop.role}-${hop.line}-${hop.symbol}`}>
            {index > 0 && <span aria-hidden className="shrink-0">→</span>}
            <span
              className={`shrink-0 whitespace-nowrap ${
                hop.role === 'sink' ? 'text-red-300' : ''
              }`}
            >
              {hop.symbol}
            </span>
          </Fragment>
        ))}
      </div>
    </motion.aside>
  );
}
