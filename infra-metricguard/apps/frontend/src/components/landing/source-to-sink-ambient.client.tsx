// src/components/landing/source-to-sink-ambient.client.tsx
"use client";

import { AmbientVideo } from "./_ambient/ambient-video";

// Campaign #2 backdrop. Keep this as a quiet motion texture; the continuous
// landing-page mesh owns the actual background flow.
export function SourceToSinkAmbient() {
  return (
    <AmbientVideo
      testId="source-to-sink"
      srcDir="/source-to-sink-ambient"
      opacityClassName="opacity-[0.04]"
    />
  );
}
