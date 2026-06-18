import { ScrollReveal } from "@/components/landing/scroll-reveal";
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
      <SourceToSinkAmbient />
      <div className="relative z-10 mx-auto max-w-6xl px-4 py-20 md:px-6 md:py-28">
        <ScrollReveal>
          <div className="mb-12 text-center">
            <h2 className="text-3xl font-semibold tracking-tight md:text-4xl">
              {SECTION_COPY.heading}
            </h2>
            <p className="mx-auto mt-3 max-w-2xl text-sm text-slate-400 md:text-base">
              {SECTION_COPY.subcopy}
            </p>
          </div>
        </ScrollReveal>
        <SourceToSinkPipeline />
      </div>
    </section>
  );
}
