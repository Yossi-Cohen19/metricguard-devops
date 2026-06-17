// src/components/landing/hero-ambient.client.tsx
"use client";

import { AmbientVideo } from "./_ambient/ambient-video";

// M5 — Higgsfield hero ambient loop. Thin wrapper over the shared AmbientVideo
// (gate triple + offscreen-pause). Testids, classes, opacity, and asset paths
// are byte-identical to the pre-refactor component, so the M5 unit + e2e suites
// stay green.
export function HeroAmbient() {
  return <AmbientVideo testId="hero-ambient" srcDir="/hero-ambient" opacityClassName="opacity-40" />;
}
