/**
 * Motion design tokens — Spec 1 §8.2.
 *
 * SOURCE OF TRUTH for all client-side animation timings in the dashboard.
 * CSS-side mirror lives in src/app/globals.css as --mg-duration-* + --mg-ease-*.
 *
 * Choreography rules (enforced by code review + size-limit CI gate):
 *  - Stagger 40ms / item, hard cap 6 items (= 240ms total).
 *  - Max 6 simultaneous animations per viewport.
 *  - Delays FORBIDDEN on user-initiated transitions (hover/click/focus).
 *  - Exit faster than entrance.
 *  - Hover never uses DURATION.base (use instant or fast).
 */

import { useReducedMotion, type Transition, type Variants } from 'motion/react';

// --- Durations (seconds — Framer/Motion uses seconds, not ms) ---
export const DURATION = {
  instant: 0.05, // 50ms — tactile state flips (checkbox, toggle)
  fast: 0.12, //   120ms — hover, dropdown open, tooltip enter
  base: 0.2, //    200ms — entrances (cards, panels, rows), dialog open
  slow: 0.32, //   320ms — layout shifts (filter change, sort), sheet/drawer
  slowest: 0.48, // 480ms — full-panel entrances only; never hover/focus
} as const;

// --- Easings (4-tuple cubic-bezier; Motion accepts as `ease` prop) ---
export const EASE = {
  outQuart: [0.25, 1, 0.5, 1] as const,
  inQuart: [0.5, 0, 0.75, 0] as const,
  inOutQuart: [0.76, 0, 0.24, 1] as const,
  snap: [0.32, 0.72, 0, 1] as const,
  standard: [0.4, 0, 0.2, 1] as const,
} as const;

// --- Springs (drop-in `transition` objects) ---
export const SPRING = {
  soft: { type: 'spring', stiffness: 220, damping: 30, mass: 1 } as const,
  snappy: { type: 'spring', stiffness: 400, damping: 38, mass: 1 } as const,
} as const;

// --- Reusable variants ---
export const fadeInUp: Variants = {
  hidden: { opacity: 0, y: 8 },
  visible: {
    opacity: 1,
    y: 0,
    transition: { duration: DURATION.base, ease: EASE.outQuart },
  },
};

// staggerChildren=40ms, delayChildren=80ms (mount-choreography only — Spec 1 §8.2).
// Hard cap of 6 children = 240ms total; beyond 6, fade container as one block.
export const staggerContainer = {
  hidden: {},
  visible: {
    transition: {
      staggerChildren: 0.04,
      delayChildren: 0.08,
    },
  },
} as const satisfies Variants;

/**
 * Hook that returns a Motion `transition` honoring prefers-reduced-motion.
 * When reduced motion is requested, duration collapses to 0.01s (NOT 0) —
 * preserves `transitionend` events Radix primitives depend on.
 */
export function useMotionTransition(
  preferred: Transition = { duration: DURATION.base, ease: EASE.outQuart },
): Transition {
  const reduce = useReducedMotion();
  if (reduce) {
    return { duration: 0.00001 };
  }
  return preferred;
}
