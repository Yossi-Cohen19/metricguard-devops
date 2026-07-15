// src/components/landing/hero-ambient.client.tsx
"use client";

import { AmbientVideo } from "./_ambient/ambient-video";

// M5 — Higgsfield hero ambient loop. Kept behind the page-level gradient so the
// old continuous mesh remains the dominant visual system.
export function HeroAmbient() {
  return (
    <AmbientVideo
      testId="hero-ambient"
      srcDir="/hero-ambient"
      opacityClassName="opacity-20"
      videoPosterSrc="/hero-ambient/poster-lcp.webp"
      playDelayMs={4000}
    />
  );
}
