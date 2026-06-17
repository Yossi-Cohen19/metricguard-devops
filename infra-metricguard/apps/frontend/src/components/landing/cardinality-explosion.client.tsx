// src/components/landing/cardinality-explosion.client.tsx
"use client";

import { AmbientVideo } from "./_ambient/ambient-video";

// Landing centerpiece — cinematic Higgsfield abstract loop (no UI/text/glyphs)
// for the dedicated interstitial after the hero. Higher opacity than the other
// ambients because this section IS the visual; the only words live in the DOM
// caption rendered alongside it in page.tsx.
export function CardinalityExplosion() {
  return <AmbientVideo testId="cardinality-explosion" srcDir="/cardinality-explosion" opacityClassName="opacity-80" />;
}
