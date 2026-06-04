import { useEffect, useState } from 'react';
import { useReducedMotion } from 'motion/react';
import { EASE } from '@/lib/motion';

// Plan 4 Phase 2 Task 8.6 — Cinematic count-up for the /teams podium $/mo.
//
// Samples a cubic-bezier easing curve at requestAnimationFrame intervals
// over `durationMs` (default 320ms = DURATION.slow) and snaps to `target`
// when prefers-reduced-motion is active. Integer-rounded so the rendered
// text is stable frame-to-frame (`tabular-nums` keeps glyph widths fixed).

/**
 * 1D cubic-bezier sample along the y-axis. The dashboard's easing curves
 * (Spec 1 §8.2) are 4-tuples `[p1x, p1y, p2x, p2y]`; this approximation is
 * sufficient for per-frame ease sampling — we do not need exact x→y inversion.
 */
function cubicBezier(_p1x: number, p1y: number, _p2x: number, p2y: number, t: number): number {
  const cy = 3 * p1y;
  const by = 3 * (p2y - p1y) - cy;
  const ay = 1 - cy - by;
  return ((ay * t + by) * t + cy) * t;
}

export interface UseCountUpOptions {
  /** Animation duration in ms. Defaults to DURATION.slow (320ms). */
  durationMs?: number;
  /** Easing curve. Only `outQuart` is currently wired. */
  easing?: 'outQuart';
}

/**
 * Animates a numeric value from 0 to `target` over `durationMs` using
 * EASE.outQuart. Honors prefers-reduced-motion (snaps to target on first
 * render — no animation, no rAF cost).
 */
export function useCountUp(target: number, opts: UseCountUpOptions = {}): number {
  const { durationMs = 320 } = opts;
  const reduce = useReducedMotion();
  const [value, setValue] = useState<number>(reduce ? target : 0);

  useEffect(() => {
    if (reduce) {
      setValue(target);
      return;
    }
    const [c1x, c1y, c2x, c2y] = EASE.outQuart;
    let raf = 0;
    let start = -1;
    const tick = (now: number) => {
      // Anchor `start` on the first rAF tick (using the timestamp the platform
      // hands us) so the elapsed window matches the rAF clock — performance.now()
      // and the rAF DOMHighResTimeStamp can be on different time bases under
      // jsdom + vitest fake timers.
      if (start < 0) start = now;
      const t = Math.min(1, (now - start) / durationMs);
      const eased = cubicBezier(c1x, c1y, c2x, c2y, t);
      setValue(Math.round(eased * target));
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, durationMs, reduce]);

  return value;
}
