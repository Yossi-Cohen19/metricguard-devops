// src/components/landing/source-to-sink-ambient.client.tsx
"use client";

import { AmbientVideo } from "./_ambient/ambient-video";

// Campaign #2 backdrop — the warp-burst loop relocated from the retired
// Cardinality Explosion section. Lower opacity than that section (was 0.80)
// so the code-rendered pipeline reads clearly on top.
export function SourceToSinkAmbient() {
  return (
    <AmbientVideo
      testId="source-to-sink"
      srcDir="/source-to-sink-ambient"
      opacityClassName="opacity-30"
    />
  );
}
