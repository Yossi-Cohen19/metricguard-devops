// src/components/landing/source-to-sink-ambient.client.tsx
"use client";

import { AmbientVideo } from "./_ambient/ambient-video";

// Campaign #2 backdrop — the warp-burst loop relocated from the retired
// Cardinality Explosion section. opacity-20 (lowered from 0.30) so the
// code-rendered pipeline AND the SectionAurora gradient behind it read clearly;
// at 0.30 the bright warp rays washed out the restored gradient and made the
// section read as a hard band against its neighbors.
export function SourceToSinkAmbient() {
  return (
    <AmbientVideo
      testId="source-to-sink"
      srcDir="/source-to-sink-ambient"
      opacityClassName="opacity-20"
    />
  );
}
