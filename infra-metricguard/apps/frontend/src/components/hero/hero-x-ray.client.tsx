'use client';

import { useEffect, useRef } from 'react';
import gsap from 'gsap';

export type HeroXRayProps = {
  ariaLabel?: string;
};

export function HeroXRay({ ariaLabel = 'Source-to-sink X-Ray: unbounded label tainting a Prometheus counter' }: HeroXRayProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const scanlineRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const mm = gsap.matchMedia();
    mm.add('(prefers-reduced-motion: no-preference)', () => {
      if (!scanlineRef.current) return;
      const tl = gsap.timeline({ repeat: -1, repeatDelay: 0 });
      tl.fromTo(
        scanlineRef.current,
        { yPercent: -120, opacity: 0 },
        { yPercent: 220, opacity: 0.65, duration: 6, ease: 'power1.inOut' },
      );
      return () => { tl.kill(); };
    });
    return () => { mm.revert(); };
  }, []);

  return (
    <div
      ref={panelRef}
      data-testid="hero-x-ray-panel"
      role="img"
      aria-label={ariaLabel}
      className="relative overflow-hidden rounded-lg border border-white/10 bg-black/80 p-6 font-mono text-sm text-emerald-200"
    >
      <pre className="whitespace-pre leading-relaxed">
{`// loki/distributor.go
counter.WithLabelValues(req.TenantID, req.UserID).Inc()
//                                  ^^^^^^^^^^ unbounded label
// -> ~4.2M series/day -> $998/mo waste`}
      </pre>
      <div
        ref={scanlineRef}
        data-testid="hero-x-ray-scanline"
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-px bg-mg-danger-glow shadow-[0_0_24px_hsl(var(--mg-danger-glow)/0.65)]"
      />
    </div>
  );
}
