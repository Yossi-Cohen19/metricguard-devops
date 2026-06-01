"use client";

import { useEffect, useRef } from 'react';

// Plan 2 Inc 5 Task 5.12 — Minimal CSS-keyframe confetti.
//
// 16 absolutely-positioned dots, each with a randomized translate target,
// driven by the `mg-confetti-fall` keyframe in globals.css. No external
// dependency; total runtime cost is ~16 DOM nodes that self-remove after
// 700ms. Reduced-motion users get nothing (spec §7 cinematic-moment
// language — confetti is a celebration, not a UI control, so silencing it
// for prefers-reduced-motion is correct).
//
// Driven by a numeric `trigger` prop — the parent shell increments it on
// each successful coupon redemption; trigger === 0 means "do nothing" so
// the very first mount stays silent.
export function CouponConfetti({ trigger }: { trigger: number }) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (trigger === 0) return;
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (mq?.matches) return;
    const host = hostRef.current;
    if (!host) return;
    const N = 16;
    for (let i = 0; i < N; i++) {
      const d = document.createElement('span');
      d.className = 'mg-confetti-dot';
      d.style.setProperty(
        '--mg-confetti-x',
        `${(Math.random() * 200 - 100).toFixed(0)}px`,
      );
      d.style.setProperty(
        '--mg-confetti-y',
        `${(80 + Math.random() * 100).toFixed(0)}px`,
      );
      d.style.setProperty(
        '--mg-confetti-hue',
        `${Math.floor(Math.random() * 360)}`,
      );
      host.appendChild(d);
      setTimeout(() => d.remove(), 700);
    }
  }, [trigger]);
  return (
    <div
      ref={hostRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-visible"
    />
  );
}
