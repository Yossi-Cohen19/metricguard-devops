import { ScrollReveal } from "@/components/landing/scroll-reveal";
import { SectionAurora } from "@/components/landing/_ambient/section-aurora";
import { SourceToSinkAmbient } from "@/components/landing/source-to-sink-ambient.client";
import { SourceToSinkPipeline } from "@/components/landing/source-to-sink/source-to-sink-pipeline.client";
import { SECTION_COPY } from "@/components/landing/source-to-sink/source-to-sink-data";

// Campaign #2 — "Source → 5-layer → Sink". Replaces the retired Cardinality
// Explosion section in the same slot. Ambient backdrop (z-0) under a z-10
// code-rendered pipeline; the 5 layer labels + verdict are real DOM.
export function SourceToSinkSection() {
  return (
    <section
      data-testid="source-to-sink-section"
      className="relative overflow-hidden border-b border-border"
    >
      <SectionAurora />
      <SourceToSinkAmbient />
      <div className="relative z-10 mx-auto max-w-6xl px-4 py-20 md:px-6 md:py-28">
        <ScrollReveal>
          <div className="mb-12 text-center">
            <span className="mb-4 inline-flex items-center gap-2 rounded-full border border-sky-400/20 bg-sky-400/[0.06] px-3 py-1 font-mono text-[11px] uppercase tracking-[0.22em] text-sky-300/80">
              <span className="h-1.5 w-1.5 animate-mg-live-dot rounded-full bg-sky-400" />
              The pipeline
            </span>
            <h2 className="bg-gradient-to-b from-white to-slate-400 bg-clip-text text-3xl font-semibold tracking-tight text-transparent md:text-5xl">
              {SECTION_COPY.heading}
            </h2>
            <p className="mx-auto mt-4 max-w-2xl text-sm leading-relaxed text-slate-400 md:text-base">
              {SECTION_COPY.subcopy}
            </p>
          </div>
        </ScrollReveal>
        <SourceToSinkPipeline />
      </div>
    </section>
  );
}
