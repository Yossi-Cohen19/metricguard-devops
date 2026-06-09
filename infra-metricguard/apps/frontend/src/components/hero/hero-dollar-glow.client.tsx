'use client';
import { useEffect, useRef } from 'react';
import { DollarSign } from 'lucide-react';
import gsap from 'gsap';

export interface HeroDollarGlowProps {
  amount: number;
}

/**
 * HeroDollarGlow — Plan 4 Phase 2 Task 6.7 (GAP 7).
 *
 * Cinematic moment on the danger-dollar: multi-layer neon-red text-shadow glow
 * (.mg-dollar-glow utility in globals.css) plus a GSAP-driven sine-pulse
 * filter:drop-shadow that respects (prefers-reduced-motion: reduce).
 *
 * Used only by the /overview hero in the "happy" (populated) variant — see
 * hero.tsx. Empty / all-clean variants render a different dollar (no glow).
 */
export function HeroDollarGlow({ amount }: HeroDollarGlowProps) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!ref.current) return;
    if (
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }
    // 2026-06-09 — pulse softened. drop-shadow 14px@1.0 → 6px@0.55, duration
    // 2s → 3.5s. The dollar still breathes but no longer reads as a fire alarm.
    const anim = gsap.to(ref.current, {
      filter: 'drop-shadow(0 0 6px rgba(239,68,68,0.55))',
      duration: 3.5,
      yoyo: true,
      repeat: -1,
      ease: 'sine.inOut',
    });
    // Defensive cleanup: jsdom test mocks of gsap may return undefined from
    // .to() (see tests/components/hero.test.tsx). Guard so cleanup never
    // crashes the test renderer's unmount path.
    return () => {
      if (anim && typeof (anim as { kill?: () => void }).kill === 'function') {
        anim.kill();
      }
    };
  }, []);
  return (
    <span ref={ref} className="inline-flex items-baseline gap-2 mg-dollar-glow">
      <DollarSign aria-hidden="true" className="h-12 w-12 text-red-500" />
      <span
        data-testid="hero-dollar-digits"
        className="font-black text-neutral-100 tabular-nums text-[84px] leading-none mg-dollar-glow"
      >
        {amount.toLocaleString()}
      </span>
    </span>
  );
}
