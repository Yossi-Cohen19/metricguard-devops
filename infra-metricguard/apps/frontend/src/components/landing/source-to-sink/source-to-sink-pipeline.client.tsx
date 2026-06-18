"use client";

import { useEffect, useRef, useState } from "react";
import { useAmbientGate } from "../_ambient/use-ambient-gate";
import { useSourceToSinkSequence } from "./use-source-to-sink-sequence";
import {
  PIPELINE_LAYERS,
  SOURCE_LINE_PREFIX,
  SOURCE_LINE_SUFFIX,
  TOKEN_LABEL,
  VERDICT,
} from "./source-to-sink-data";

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

  return (
    <div ref={rootRef} data-testid="source-to-sink-pipeline" className="flex flex-col gap-10">
      <div
        data-testid="s2s-row"
        className="flex flex-col items-stretch gap-8 md:flex-row md:items-center md:gap-4"
      >
        {/* Source code card */}
        <div
          data-testid="s2s-source"
          className="shrink-0 rounded-xl border border-border/50 bg-card/40 px-4 py-3 font-mono text-xs text-muted-foreground md:text-sm"
        >
          <span>{SOURCE_LINE_PREFIX}</span>
          <span
            data-testid="s2s-token"
            className={`rounded px-1.5 py-0.5 font-semibold text-primary ring-1 ring-primary/40 transition-all duration-500 ${
              step > 0
                ? "bg-primary/20 shadow-[0_0_18px_rgba(56,189,248,0.55)]"
                : "bg-primary/10"
            }`}
          >
            {TOKEN_LABEL}
          </span>
          <span>{SOURCE_LINE_SUFFIX}</span>
        </div>

        {/* Rail + 5 gates */}
        <ol
          data-testid="s2s-rail"
          className="relative grid flex-1 grid-cols-1 gap-4 md:grid-cols-5 md:gap-2"
        >
          <span
            aria-hidden="true"
            className="pointer-events-none absolute left-4 right-4 top-4 hidden h-px bg-gradient-to-r from-primary/50 via-border to-border md:block"
          />
          {PIPELINE_LAYERS.map((l) => {
            const lit = step >= l.n;
            return (
              <li
                key={l.n}
                data-testid={`s2s-gate-${l.n}`}
                data-lit={lit}
                className="relative flex flex-col items-center gap-2 text-center"
              >
                <span
                  className={`relative z-10 flex h-8 w-8 items-center justify-center rounded-full border font-mono text-xs font-semibold transition-colors duration-300 ${
                    lit
                      ? "border-primary bg-primary/15 text-primary shadow-[0_0_16px_rgba(56,189,248,0.45)]"
                      : "border-border/60 bg-background text-muted-foreground"
                  }`}
                >
                  {l.n}
                </span>
                <span
                  data-testid={`s2s-label-${l.n}`}
                  className={`text-sm font-medium ${lit ? "text-foreground" : "text-muted-foreground"}`}
                >
                  {l.label}
                </span>
                <span
                  data-testid={`s2s-annotation-${l.n}`}
                  aria-hidden={!lit}
                  className={`text-[11px] leading-tight transition-opacity duration-300 ${
                    lit ? "opacity-100" : "opacity-0"
                  } ${l.n === 4 ? "font-mono font-semibold text-rose-400" : "text-primary/80"}`}
                >
                  {l.annotation}
                </span>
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
          className={`flex h-12 w-12 shrink-0 items-center justify-center self-center rounded-full border border-border/60 transition-opacity duration-500 ${
            isFinal ? "opacity-30" : "opacity-50"
          }`}
        >
          <span className="h-5 w-5 rounded-sm border border-muted-foreground/50" />
        </div>
      </div>

      {/* Verdict — resolves at the final step, just short of the sink. */}
      {isFinal && (
        <div data-testid="s2s-verdict" className="text-center">
          <span
            data-testid="s2s-verdict-level"
            className="inline-flex items-center rounded-full border border-rose-400/40 bg-rose-400/10 px-2.5 py-0.5 font-mono text-xs font-semibold text-rose-300"
          >
            {VERDICT.level} · {VERDICT.costLabel}
          </span>
          <p className="mt-2 text-sm text-muted-foreground">{VERDICT.resolveLine}</p>
          <p
            data-testid="s2s-illustrative"
            className="mt-1 text-[11px] italic text-muted-foreground/70"
          >
            {VERDICT.illustrativeTag}
          </p>
          {!posterOnly && (
            <button
              type="button"
              data-testid="s2s-replay"
              aria-label="Replay the pipeline animation"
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
