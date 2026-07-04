"use client";

import { useEffect, useRef, useState } from "react";
import { useReducedMotion } from "motion/react";
import type { FindingDetail } from "@/lib/api";
import { useSourceToSinkSequence } from "@/components/landing/source-to-sink/use-source-to-sink-sequence";
import { FindingTraceFlow } from "@/components/findings/finding-trace-flow";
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

  const activeStageCount = isFinal ? model.stages.length : Math.min(model.stages.length, step);

  return (
    <div
      ref={rootRef}
      data-testid="finding-taint-trace"
      className="rounded-lg border border-border bg-card/50 p-4"
    >
      <div className="mb-4 grid gap-3 lg:grid-cols-[minmax(0,0.72fr)_minmax(0,1fr)]">
        <div
          data-testid="ftt-source"
          className="rounded-lg border border-border/70 bg-background/70 px-4 py-3 font-mono text-xs text-muted-foreground md:text-sm"
        >
          <span>{model.sourceLine}</span>
          {" -> "}
          <span
            data-testid="ftt-token"
            className={`rounded px-1.5 py-0.5 font-semibold text-blue-800 ring-1 ring-primary/40 transition-all duration-500 dark:text-blue-200 ${
              step > 0
                ? "bg-primary/20 shadow-[0_0_18px_rgba(56,189,248,0.40)]"
                : "bg-primary/10"
            }`}
          >
            {model.token}
          </span>
        </div>
        <div
          data-testid="ftt-sink"
          data-exploded="false"
          data-quarantined={isFinal}
          className="rounded-lg border border-border/70 bg-muted/25 px-4 py-3 text-sm"
        >
          <p className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
            Sink status
          </p>
          <p className="mt-1 text-muted-foreground">
            Evidence reaches a metric sink; production emission is blocked by review.
          </p>
        </div>
      </div>

      <FindingTraceFlow
        title="Source to sink taint trace"
        stages={model.stages}
        verdictLabel={model.verdict.level}
        costLabel={model.verdict.costLabel}
        testId="ftt-rail"
        gateTestPrefix="ftt-gate"
        activeStageCount={activeStageCount}
      />

      {/* Verdict — resolves at the final step, just short of the sink. */}
      {isFinal && (
        <div data-testid="ftt-verdict" className="mt-6 text-center">
          <span
            data-testid="ftt-verdict-level"
            className="inline-flex items-center rounded-full border border-red-700/30 bg-red-50 px-2.5 py-0.5 font-mono text-xs font-semibold text-red-700 dark:border-rose-300/40 dark:bg-rose-400/10 dark:text-rose-200"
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
