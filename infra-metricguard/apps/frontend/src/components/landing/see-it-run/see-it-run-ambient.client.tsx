// src/components/landing/see-it-run/see-it-run-ambient.client.tsx
"use client";

import { AmbientVideo } from "../_ambient/ambient-video";

// M6 — Higgsfield see-it-run ambient loop behind the terminal. Thin wrapper over
// the shared AmbientVideo. opacity-25 (lower than the hero) keeps the terminal
// foreground readable. Testids/classes/asset paths byte-identical to the
// pre-refactor component so the M6 unit + e2e suites stay green.
export function SeeItRunAmbient() {
  return <AmbientVideo testId="see-it-run-ambient" srcDir="/see-it-run-ambient" opacityClassName="opacity-25" />;
}
