'use client';

import * as React from 'react';
import { useReducedMotion } from 'motion/react';
import { cn } from '@/lib/utils';

export interface AnimatedNumeralProps {
  value: number;
  prefix?: string;
  suffix?: string;
  durationMs?: number;
  className?: string;
  ariaLabel?: string;
}

const fmt = (n: number) =>
  Math.round(n).toLocaleString(undefined, { maximumFractionDigits: 0 });

/**
 * Eased count-up via requestAnimationFrame; mirrors lib/motion.ts EASE.outQuart
 * (1 - (1 - t)^4). Respects prefers-reduced-motion via motion/react gate —
 * when reduced, renders the final value on mount and skips animation.
 */
export function AnimatedNumeral({
  value,
  prefix = '',
  suffix = '',
  durationMs = 1200,
  className,
  ariaLabel,
}: AnimatedNumeralProps) {
  const reduce = useReducedMotion();
  const [display, setDisplay] = React.useState<number>(reduce ? value : 0);

  React.useEffect(() => {
    if (reduce) {
      setDisplay(value);
      return;
    }
    // Use Date.now() (rather than performance.now()) so the elapsed
    // calculation tracks fake timers in vitest's jsdom environment.
    const start = Date.now();
    let raf = 0;
    const tick = () => {
      const t = Math.min((Date.now() - start) / durationMs, 1);
      // outQuart easing — mirrors lib/motion.ts EASE.outQuart curve.
      const eased = 1 - Math.pow(1 - t, 4);
      setDisplay(value * eased);
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, durationMs, reduce]);

  return (
    <span
      data-testid="animated-numeral"
      className={cn('tabular-nums', className)}
      aria-label={ariaLabel ?? `${prefix}${fmt(value)}${suffix}`}
    >
      {prefix}
      {fmt(display)}
      {suffix}
    </span>
  );
}
