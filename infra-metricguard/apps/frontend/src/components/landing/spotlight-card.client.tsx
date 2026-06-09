'use client';

import { useRef, type ReactNode } from 'react';

// 2026-06-09 — premium border-glow wrapper for repeated interactive cards
// on the public surface (capabilities, pricing-preview, build-vs-buy).
//
// Implementation is deliberately minimal: a single ref-bound mousemove
// handler writes --mg-spot-x / --mg-spot-y as CSS custom properties via
// style.setProperty. No React state. No re-renders. The visual effect
// (radial gradient masked to the border) lives entirely in globals.css
// under .mg-spotlight-card.
//
// On touch / coarse-pointer devices the ::before pseudo is hidden by a
// (hover: none) media query, so the wrapper is structurally inert there.

export interface SpotlightCardProps {
  children: ReactNode;
  className?: string;
  /** Forwarded for data-testid pass-through on the inner article. */
  asChild?: never;
}

export function SpotlightCard({ children, className = '' }: SpotlightCardProps) {
  const ref = useRef<HTMLDivElement>(null);

  return (
    <div
      ref={ref}
      onMouseMove={(e) => {
        const el = ref.current;
        if (!el) return;
        const rect = el.getBoundingClientRect();
        el.style.setProperty('--mg-spot-x', `${e.clientX - rect.left}px`);
        el.style.setProperty('--mg-spot-y', `${e.clientY - rect.top}px`);
      }}
      className={`mg-spotlight-card ${className}`}
    >
      {children}
    </div>
  );
}
