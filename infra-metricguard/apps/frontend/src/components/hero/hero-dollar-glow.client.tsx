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
 * Calm impact numeral for the populated overview hero: a small severity accent
 * plus a restrained text-shadow utility in globals.css. The GSAP pulse remains
 * very soft and respects (prefers-reduced-motion: reduce).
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
    // Lane 44 — keep motion visible but below the dashboard's data hierarchy.
    const anim = gsap.to(ref.current, {
      filter: 'drop-shadow(0 0 5px rgba(239,68,68,0.22))',
      duration: 4.2,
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
      <DollarSign aria-hidden="true" className="h-8 w-8 text-severity-critical md:h-9 md:w-9" />
      <span
        data-testid="hero-dollar-digits"
        className="text-5xl font-semibold leading-none text-neutral-50 tabular-nums md:text-6xl"
      >
        {amount.toLocaleString()}
      </span>
    </span>
  );
}
