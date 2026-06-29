"use client";

import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  HelpCircle,
  Radar,
  RotateCcw,
  ScanSearch,
  Share2,
  ShieldAlert,
  Workflow,
  type LucideIcon,
} from "lucide-react";
import { useAmbientGate } from "../_ambient/use-ambient-gate";
import { useSourceToSinkSequence } from "./use-source-to-sink-sequence";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  PIPELINE_LAYERS,
  SECTION_COPY,
  SOURCE_LINE_PREFIX,
  SOURCE_LINE_SUFFIX,
  TOKEN_LABEL,
  VERDICT,
} from "./source-to-sink-data";

// Lucide icon per layer (data file carries only the key, so it stays JSX-free).
const ICONS: Record<string, LucideIcon> = {
  scan: ScanSearch,
  flow: Workflow,
  taint: Share2,
  verdict: ShieldAlert,
  radar: Radar,
};

// Colour per classifier outcome shown stacked under the verdict layer.
const VERDICT_TONE: Record<"danger" | "review" | "noise", string> = {
  danger: "text-rose-400",
  review: "text-amber-300",
  noise: "text-emerald-400",
};

export function SourceToSinkPipeline() {
  const { posterOnly } = useAmbientGate();
  // visible is one-way (IO disconnects after first hit); replayKey drives re-sequencing.
  const [visible, setVisible] = useState(false);
  const [replayKey, setReplayKey] = useState(0);
  const rootRef = useRef<HTMLDivElement | null>(null);

  // Reveal once the section scrolls into view (drives the sequence start).
  useEffect(() => {
    if (posterOnly) {
      setVisible(true);
      return;
    }
    const el = rootRef.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setVisible(true);
            io.disconnect();
            break;
          }
        }
      },
      { threshold: 0.3 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [posterOnly]);

  const { step, isFinal } = useSourceToSinkSequence({
    reducedMotion: posterOnly,
    visible,
    replayKey,
  });

  // Energy fill across the rail: empty until the first gate lights, full at the
  // verdict step. Drives the gradient progress line + the travelling pulse.
  const progress = Math.max(0, Math.min(step, PIPELINE_LAYERS.length)) / PIPELINE_LAYERS.length;

  return (
    <div ref={rootRef} data-testid="source-to-sink-pipeline" className="flex flex-col gap-10">
      {/* Glass panel that frames the whole flow with a soft inner glow. */}
      <div className="relative overflow-hidden rounded-3xl border border-white/10 bg-gradient-to-b from-white/[0.04] to-white/[0.01] p-5 shadow-[0_8px_40px_-12px_rgba(0,0,0,0.6)] backdrop-blur-sm md:p-8">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 -top-24 h-48"
          style={{ background: "radial-gradient(60% 100% at 50% 0%, rgba(56,189,248,0.14), transparent 70%)" }}
        />

        {/* Demo eyebrow — frames the animated walkthrough as a SINGLE
            illustrative label, distinct from the corpus-wide benchmark band. */}
        <div
          data-testid="s2s-demo-tag"
          className="relative mb-6 flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.2em] text-sky-300/60"
        >
          <span aria-hidden="true" className="h-1 w-1 rounded-full bg-sky-400/70" />
          {SECTION_COPY.demoTag}
        </div>

        <div
          data-testid="s2s-row"
          className="relative flex flex-col items-stretch gap-8 md:flex-row md:items-center md:gap-5"
        >
          {/* Source code card — terminal styled */}
          <div
            data-testid="s2s-source"
            className="group relative shrink-0 overflow-hidden rounded-xl border border-white/10 bg-[#0b1120]/80 font-mono shadow-[0_4px_24px_-8px_rgba(0,0,0,0.7)] ring-1 ring-inset ring-white/[0.04]"
          >
            {/* Terminal title bar */}
            <div className="flex items-center gap-1.5 border-b border-white/[0.06] bg-white/[0.02] px-3 py-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-rose-400/70" />
              <span className="h-2.5 w-2.5 rounded-full bg-amber-300/70" />
              <span className="h-2.5 w-2.5 rounded-full bg-emerald-400/70" />
              <span className="ml-2 text-[10px] uppercase tracking-[0.18em] text-slate-500">
                metrics.go
              </span>
            </div>
            <div className="px-4 py-3.5 text-xs text-slate-400 md:text-sm">
              <span className="select-none text-slate-600">$ </span>
              <span className="text-sky-300/80">{SOURCE_LINE_PREFIX}</span>
              <span
                data-testid="s2s-token"
                className={`mx-px inline-block rounded px-1.5 py-0.5 font-semibold text-sky-200 ring-1 transition-all duration-500 ${
                  step > 0
                    ? "bg-sky-400/25 ring-sky-300/60 shadow-[0_0_22px_rgba(56,189,248,0.65)]"
                    : "bg-sky-400/10 ring-sky-400/30"
                }`}
              >
                {TOKEN_LABEL}
              </span>
              <span className="text-sky-300/80">{SOURCE_LINE_SUFFIX}</span>
            </div>
          </div>

          {/* Rail + 5 gates */}
          <ol
            data-testid="s2s-rail"
            className="relative grid flex-1 grid-cols-1 gap-5 md:grid-cols-5 md:gap-3"
          >
            {/* Base rail (desktop) — centred on the icon nodes (h-14 → 1.75rem) */}
            <span
              aria-hidden="true"
              className="pointer-events-none absolute left-7 right-7 top-7 hidden h-[2px] -translate-y-1/2 rounded-full bg-white/10 md:block"
            />
            {/* Energy fill — grows left→right as gates light */}
            <span
              aria-hidden="true"
              className="pointer-events-none absolute left-7 top-7 hidden h-[2px] -translate-y-1/2 rounded-full bg-gradient-to-r from-sky-400 via-cyan-300 to-sky-400 shadow-[0_0_12px_rgba(56,189,248,0.8)] transition-[width] duration-500 ease-out md:block"
              style={{ width: `calc((100% - 3.5rem) * ${progress})` }}
            />
            {/* Travelling pulse along the lit portion */}
            {!posterOnly && step > 0 && !isFinal && (
              <motion.span
                aria-hidden="true"
                className="pointer-events-none absolute top-7 hidden h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-cyan-200 shadow-[0_0_16px_4px_rgba(103,232,249,0.9)] md:block"
                animate={{ left: `calc(1.75rem + (100% - 3.5rem) * ${progress})` }}
                transition={{ type: "spring", stiffness: 120, damping: 18 }}
              />
            )}

            {PIPELINE_LAYERS.map((l) => {
              const lit = step >= l.n;
              const danger = l.tone === "danger";
              const Icon = ICONS[l.icon] ?? ScanSearch;
              return (
                <li
                  key={l.n}
                  data-testid={`s2s-gate-${l.n}`}
                  data-lit={lit}
                  className="relative flex flex-col items-center gap-2.5 text-center"
                >
                  {/* Icon node with layered ring + glow */}
                  <span
                    className={`relative z-10 flex h-14 w-14 items-center justify-center rounded-2xl border transition-all duration-300 ${
                      lit
                        ? danger
                          ? "scale-105 border-rose-400/70 bg-gradient-to-b from-rose-500/25 to-rose-500/5 text-rose-200 shadow-[0_0_22px_rgba(244,63,94,0.45)]"
                          : "scale-105 border-sky-400/70 bg-gradient-to-b from-sky-400/25 to-sky-400/5 text-sky-200 shadow-[0_0_22px_rgba(56,189,248,0.45)]"
                        : "border-white/10 bg-white/[0.03] text-slate-500"
                    }`}
                  >
                    {/* step number — small badge top-right */}
                    <span
                      className={`absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full border font-mono text-[10px] font-semibold transition-colors duration-300 ${
                        lit
                          ? danger
                            ? "border-rose-400/60 bg-[#1a0a10] text-rose-200"
                            : "border-sky-400/60 bg-[#08131f] text-sky-200"
                          : "border-white/10 bg-[#0b1120] text-slate-500"
                      }`}
                    >
                      {l.n}
                    </span>
                    <Icon className="h-6 w-6" strokeWidth={1.75} aria-hidden="true" />
                  </span>

                  <span
                    className={`flex min-h-[2.4em] items-center text-[10px] font-medium uppercase leading-tight tracking-[0.16em] transition-colors duration-300 ${
                      lit ? (danger ? "text-rose-300/70" : "text-sky-300/70") : "text-slate-600"
                    }`}
                  >
                    {l.caption}
                  </span>

                  <span
                    data-testid={`s2s-label-${l.n}`}
                    className={`-mt-1 text-sm font-semibold tracking-tight transition-colors duration-300 ${
                      lit ? "text-foreground" : "text-slate-500"
                    }`}
                  >
                    {l.label}
                  </span>
                  {l.verdicts ? (
                    <div
                      data-testid={`s2s-annotation-${l.n}`}
                      aria-hidden={!lit}
                      className={`flex flex-col items-center gap-0.5 font-mono text-[11px] font-semibold leading-tight transition-opacity duration-300 ${
                        lit ? "opacity-100" : "opacity-0"
                      }`}
                    >
                      {l.verdicts.map((v) => (
                        <span key={v.label} data-testid={`s2s-verdict-${v.tone}`} className={VERDICT_TONE[v.tone]}>
                          {v.label}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <span
                      data-testid={`s2s-annotation-${l.n}`}
                      aria-hidden={!lit}
                      className={`max-w-[14ch] text-[11px] leading-tight transition-opacity duration-300 ${
                        lit ? "opacity-100" : "opacity-0"
                      } ${danger ? "font-mono font-semibold text-rose-400" : "text-sky-300/70"}`}
                    >
                      {l.annotation}
                    </span>
                  )}

                  {/* (?) click-to-explain — always available, independent of the
                      animation's lit state, so visitors can explore any layer. */}
                  <Popover>
                    <PopoverTrigger asChild>
                      <button
                        type="button"
                        data-testid={`s2s-explain-${l.n}`}
                        aria-label={`How ${l.label} works`}
                        className="mt-0.5 inline-flex h-5 w-5 items-center justify-center rounded-full border border-white/10 bg-white/[0.03] text-slate-500 transition-colors duration-200 hover:border-sky-400/40 hover:text-sky-200 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-sky-400/60"
                      >
                        <HelpCircle className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </PopoverTrigger>
                    <PopoverContent align="center" className="text-left">
                      <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-sky-300/70">
                        {l.n} · {l.caption}
                      </p>
                      <p className="mt-1 text-sm font-semibold text-foreground">{l.label}</p>
                      <p
                        data-testid={`s2s-explainer-${l.n}`}
                        className="mt-2 text-[13px] leading-relaxed text-slate-300"
                      >
                        {l.explainer}
                      </p>
                    </PopoverContent>
                  </Popover>
                </li>
              );
            })}
          </ol>

          {/* Metric sink — drawn but NEVER explodes (data-exploded is always false). */}
          <div
            data-testid="s2s-sink"
            data-exploded="false"
            data-quarantined={isFinal}
            aria-hidden="true"
            className={`relative flex h-14 w-14 shrink-0 items-center justify-center self-center rounded-2xl border transition-all duration-500 ${
              isFinal
                ? "border-rose-400/30 bg-rose-500/[0.04] opacity-40 grayscale"
                : "border-white/10 bg-white/[0.02] opacity-60"
            }`}
          >
            {/* concentric metric-store rings */}
            <span className="absolute inset-2 rounded-xl border border-dashed border-slate-500/30" />
            <span className="h-4 w-4 rounded-sm border border-slate-400/40" />
          </div>
        </div>
      </div>

      {/* Verdict — resolves at the final step, just short of the sink. */}
      <AnimatePresence>
        {isFinal && (
          <motion.div
            data-testid="s2s-verdict"
            className="text-center"
            initial={posterOnly ? false : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.4, ease: "easeOut" }}
          >
            <span
              data-testid="s2s-verdict-level"
              className="inline-flex items-center gap-1.5 rounded-full border border-rose-400/50 bg-rose-500/10 px-3.5 py-1.5 font-mono text-xs font-semibold text-rose-200 shadow-[0_0_24px_-4px_rgba(244,63,94,0.55)]"
            >
              <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
              {VERDICT.level} · {VERDICT.costLabel}
            </span>
            <p className="mx-auto mt-3 max-w-xl text-sm text-slate-300">{VERDICT.resolveLine}</p>
            <p
              data-testid="s2s-illustrative"
              className="mt-1 text-[11px] italic text-slate-500"
            >
              {VERDICT.illustrativeTag}
            </p>
            {!posterOnly && (
              <button
                type="button"
                data-testid="s2s-replay"
                aria-label="Replay the pipeline animation"
                onClick={() => setReplayKey((k) => k + 1)}
                className="mt-4 inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.03] px-3.5 py-1.5 text-xs text-slate-400 transition-colors duration-200 hover:border-sky-400/40 hover:text-sky-200"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                Replay
              </button>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
