"use client";

import { LazyMotion, domAnimation } from "motion/react";
import type { ReactNode } from "react";

export function LazyMotionProvider({ children }: { children: ReactNode }) {
  // strict={true} would forbid `motion.*` entirely; we use the soft mode
  // so legacy `motion.*` imports still render while migration completes.
  return <LazyMotion features={domAnimation}>{children}</LazyMotion>;
}
