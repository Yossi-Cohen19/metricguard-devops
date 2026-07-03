"use client";

import { useEffect, useRef, useState } from "react";
import { useReducedMotion } from "motion/react";
import type { FindingDetail } from "@/lib/api";
import { useSourceToSinkSequence } from "@/components/landing/source-to-sink/use-source-to-sink-sequence";
import { buildTaintTraceModel } from "./finding-taint-trace-data";

// Real source→5-layer→sink taint trace for a single finding. Mirrors the
// VISUAL of the landing-page SourceToSinkPipeline, but every value is read
// from the actual finding (no illustrative tag). Reuses the shared sequencer
// (S2S_STEP_MS / S2S_FINAL_STEP) so the gate-lighting cadence matches.
export function FindingTaintTrace({ finding }: { finding: FindingDetail }) {
  const reducedMotion = Boolean(useReducedMotion());
  // visible is one-way (IO disconnects after first hit); replayKey re-runs it.
  const [visible, setVisible] = useState(false);
  const [replayKey, setReplayKey] = useState(0);
  const rootRef = useRef<HTMLDivElement | null>(null);

  // Reveal once the trace scrolls into view (drives the sequence start).
  // Under reduced motion the sequencer snaps to the final step regardless,
  // so we still flip visible so a later motion-pref change resolves cleanly.
  useEffect(() => {
    if (reducedMotion) {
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
  }, [reducedMotion]);

  const { step, isFinal } = useSourceToSinkSequence({
    reducedMotion,
    visible,
    replayKey,
  });

  const model = buildTaintTraceModel(finding);
  if (!model) return null;

  return (
    <div
      ref={rootRef}
      data-testid="finding-taint-trace"
      className="rounded-lg border border-border bg-card/50 px-4 py-4"
    >
      <p className="mb-4 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
        Source → Sink Taint Trace
      </p>

      <div
        data-testid="ftt-row"
        className="flex flex-col items-stretch gap-6 md:flex-row md:items-center md:gap-4"
      >
        {/* Source code card — the tainted token is highlighted. */}
        <div
          data-testid="ftt-source"
          className="shrink-0 rounded-xl border border-border/50 bg-background/60 px-4 py-3 font-mono text-xs text-muted-foreground md:text-sm"
        >
          <span>{model.sourceLine}</span>
          {" → "}
          <span
            data-testid="ftt-token"
            className={`rounded px-1.5 py-0.5 font-semibold text-primary ring-1 ring-primary/40 transition-all duration-500 ${
              step > 0
                ? "bg-primary/20 shadow-[0_0_18px_rgba(56,189,248,0.55)]"
                : "bg-primary/10"
            }`}
          >
            {model.token}
          </span>
        </div>

        {/* Rail + real finding stages. */}
        <ol
          data-testid="ftt-rail"
          className="relative grid flex-1 grid-cols-1 gap-4 md:grid-cols-5 md:gap-2"
        >
          <span
            aria-hidden="true"
            className="pointer-events-none absolute left-4 right-4 top-4 hidden h-px bg-gradient-to-r from-primary/50 via-border to-border md:block"
          />
          {model.gates.map((gate) => {
            const lit = step >= gate.n;
            return (
              <li
                key={gate.n}
                data-testid={`ftt-gate-${gate.n}`}
                data-lit={lit}
                // min-w-0 lets the grid column shrink so annotation text wraps
                // inside its cell instead of overflowing into neighbouring gates.
                className="relative flex min-w-0 flex-col items-center gap-2 text-center"
              >
                <span
                  className={`relative z-10 flex h-8 w-8 items-center justify-center rounded-full border font-mono text-xs font-semibold transition-colors duration-300 ${
                    lit
                      ? "border-primary bg-primary/15 text-primary shadow-[0_0_16px_rgba(56,189,248,0.45)]"
                      : "border-border/60 bg-background text-muted-foreground"
                  }`}
                >
                  {gate.n}
                </span>
                <span
                  data-testid={`ftt-label-${gate.n}`}
                  className={`text-sm font-medium ${
                    lit ? "text-foreground" : "text-muted-foreground"
                  }`}
                >
                  {gate.label}
                </span>
                <span
                  data-testid={`ftt-annotation-${gate.n}`}
                  aria-hidden={!lit}
                  className={`max-w-full break-words text-[11px] leading-tight transition-opacity duration-300 ${
                    lit ? "opacity-100" : "opacity-0"
                  } ${
                    gate.label === "Signal classifier"
                      ? "font-mono font-semibold text-rose-400"
                      : "text-primary/80"
                  }`}
                >
                  {gate.annotation}
                </span>
              </li>
            );
          })}
        </ol>

        {/* Metric sink — evidence shows reachability; the scanner catches it before production. */}
        <div
          data-testid="ftt-sink"
          data-exploded="false"
          data-quarantined={isFinal}
          aria-hidden="true"
          className={`flex h-12 w-12 shrink-0 items-center justify-center self-center rounded-full border border-border/60 transition-opacity duration-500 ${
            isFinal ? "opacity-30" : "opacity-50"
          }`}
        >
          <span className="h-5 w-5 rounded-sm border border-muted-foreground/50" />
        </div>
      </div>

      {/* Verdict — resolves at the final step, just short of the sink. */}
      {isFinal && (
        <div data-testid="ftt-verdict" className="mt-6 text-center">
          <span
            data-testid="ftt-verdict-level"
            className="inline-flex items-center rounded-full border border-rose-400/40 bg-rose-400/10 px-2.5 py-0.5 font-mono text-xs font-semibold text-rose-300"
          >
            {model.verdict.level} · {model.verdict.costLabel}
          </span>
          <p className="mt-2 text-sm text-muted-foreground">
            Evidence shows this value reaches the metric sink; MetricGuard caught it before production.
          </p>
          {!reducedMotion && (
            <button
              type="button"
              data-testid="ftt-replay"
              aria-label="Replay the taint-trace animation"
              onClick={() => setReplayKey((k) => k + 1)}
              className="mt-3 inline-flex items-center gap-1 rounded-full border border-border/60 px-3 py-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
            >
              ↻ Replay
            </button>
          )}
        </div>
      )}
    </div>
  );
}
