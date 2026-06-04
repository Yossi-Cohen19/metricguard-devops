"use client";

import { motion } from "motion/react";

export function OverviewAnimations({ children }: { children: React.ReactNode }) {
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.3 }}
    >
      {children}
    </motion.div>
  );
}

export function AnimateSection({
  children,
  delay = 0,
  className,
  // Plan 4 Phase 3 Inc 13 Task 13.5 — passthrough so /overview/page.tsx can
  // tag each section with `data-testid="overview-section-*"` for the
  // vertical-stack ordering Playwright spec. Default undefined = no attribute.
  "data-testid": dataTestId,
}: {
  children: React.ReactNode;
  delay?: number;
  className?: string;
  "data-testid"?: string;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.45, delay, ease: [0.25, 0.4, 0.25, 1] }}
      className={className}
      data-testid={dataTestId}
    >
      {children}
    </motion.div>
  );
}
