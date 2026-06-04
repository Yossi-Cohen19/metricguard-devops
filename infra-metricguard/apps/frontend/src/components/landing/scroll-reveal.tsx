"use client";

import { motion, useInView, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";

// Detect screenshot-harness snapshot mode set by the capture tool via
// addInitScript: `document.documentElement.dataset.snapshot = 'true'`.
// SSR-safe — server-side returns false; client re-checks on mount so the
// first interactive render bypasses opacity-0 IntersectionObserver gating.
function useSnapshotMode(): boolean {
  const [snapshot, setSnapshot] = useState<boolean>(false);
  useEffect(() => {
    if (
      typeof document !== "undefined" &&
      document.documentElement.dataset.snapshot === "true"
    ) {
      setSnapshot(true);
    }
  }, []);
  return snapshot;
}

export function ScrollReveal({
  children,
  className,
  delay = 0,
}: {
  children: React.ReactNode;
  className?: string;
  delay?: number;
}) {
  const ref = useRef(null);
  const isInView = useInView(ref, { once: true, margin: "-80px" });
  // Short-circuit to a plain div under EITHER (a) prefers-reduced-motion
  // — vestibular safety; rank=85 — OR (b) data-snapshot harness mode so
  // static PNG captures show the full page without IntersectionObserver
  // gating. The wrapper still passes through className for layout parity.
  const reducedMotion = useReducedMotion();
  const snapshot = useSnapshotMode();
  if (reducedMotion || snapshot) {
    return <div className={className}>{children}</div>;
  }

  return (
    <motion.div
      ref={ref}
      initial={{ opacity: 0, y: 24 }}
      animate={isInView ? { opacity: 1, y: 0 } : {}}
      transition={{ duration: 0.5, delay, ease: [0.25, 0.4, 0.25, 1] }}
      className={className}
    >
      {children}
    </motion.div>
  );
}
