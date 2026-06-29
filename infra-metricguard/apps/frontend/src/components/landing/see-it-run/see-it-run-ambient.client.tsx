// src/components/landing/see-it-run/see-it-run-ambient.client.tsx
"use client";

import { AmbientVideo } from "../_ambient/ambient-video";

// M6 — Higgsfield see-it-run ambient loop behind the terminal. Kept faint so it
// reads as motion inside the global page mesh, not a separate section backdrop.
export function SeeItRunAmbient() {
  return (
    <AmbientVideo
      testId="see-it-run-ambient"
      srcDir="/see-it-run-ambient"
      opacityClassName="opacity-[0.14]"
    />
  );
}
