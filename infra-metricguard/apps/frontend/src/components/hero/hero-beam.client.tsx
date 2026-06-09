'use client';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import gsap from 'gsap';

// 2026-06-09 — toned down from neon-red (0.85) to a softer amber-red ember
// (0.45). Still signals "danger flows code → dollars" but stops looking
// like a stray drawn line across whitespace.
const STROKE = 'rgba(248, 113, 113, 0.45)';

/**
 * HeroBeam — Plan 4 Phase 2 Task 6.8 (GAP 6).
 *
 * Draws a connecting red SVG beam from the hero code panel's danger-var
 * (`[data-danger-var]`, set by HeroCodePanel on the highlighted token) to the
 * cost amount anchor (`[data-cost-anchor]`, wrapped in hero.tsx around the
 * HeroDollarGlow span). The beam visually completes the "danger flows from
 * code into dollars" cinematic narrative.
 *
 * Implementation notes:
 *   - Renders absolutely positioned inside its parent (parent must be
 *     `position: relative`). HeroBeam queries `[data-danger-var]` and
 *     `[data-cost-anchor]` within its direct parent element.
 *   - Measures via getBoundingClientRect on mount + ResizeObserver
 *     (polyfilled in jsdom by tests/setup.ts).
 *   - Animates a single line with a GSAP strokeDashoffset draw-in;
 *     respects (prefers-reduced-motion: reduce).
 *   - Renders a hidden placeholder line when anchors are missing so the SVG
 *     still mounts and tests / consumers can find a stroked element.
 *   - `aria-hidden="true"` + `pointer-events-none` because the beam is pure
 *     decoration on top of already-meaningful code + cost panels.
 */
export function HeroBeam() {
  const svgRef = useRef<SVGSVGElement>(null);
  const lineRef = useRef<SVGLineElement>(null);
  const [coords, setCoords] = useState<{
    x1: number;
    y1: number;
    x2: number;
    y2: number;
  } | null>(null);

  useLayoutEffect(() => {
    function measure() {
      const svg = svgRef.current;
      if (!svg) return;
      const parent = svg.parentElement;
      if (!parent) return;
      const danger = parent.querySelector<HTMLElement>('[data-danger-var]');
      const cost = parent.querySelector<HTMLElement>('[data-cost-anchor]');
      if (!danger || !cost) return;
      const parentBox = parent.getBoundingClientRect();
      const d = danger.getBoundingClientRect();
      const c = cost.getBoundingClientRect();
      setCoords({
        x1: d.right - parentBox.left,
        y1: d.top + d.height / 2 - parentBox.top,
        x2: c.left - parentBox.left,
        y2: c.top + c.height / 2 - parentBox.top,
      });
    }
    measure();
    let ro: ResizeObserver | undefined;
    if (typeof ResizeObserver !== 'undefined' && svgRef.current?.parentElement) {
      ro = new ResizeObserver(measure);
      ro.observe(svgRef.current.parentElement);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', measure);
    }
    return () => {
      ro?.disconnect();
      if (typeof window !== 'undefined') {
        window.removeEventListener('resize', measure);
      }
    };
  }, []);

  useEffect(() => {
    if (!lineRef.current || !coords) return;
    const len = Math.hypot(coords.x2 - coords.x1, coords.y2 - coords.y1);
    lineRef.current.style.strokeDasharray = `${len}`;
    lineRef.current.style.strokeDashoffset = `${len}`;
    if (
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ) {
      lineRef.current.style.strokeDashoffset = '0';
      return;
    }
    const anim = gsap.to(lineRef.current, {
      strokeDashoffset: 0,
      duration: 1.0,
      ease: 'power2.out',
    });
    // Defensive: jsdom test mocks of gsap may return undefined from .to().
    return () => {
      if (anim && typeof (anim as { kill?: () => void }).kill === 'function') {
        anim.kill();
      }
    };
  }, [coords]);

  return (
    <svg
      ref={svgRef}
      data-testid="hero-beam"
      className="pointer-events-none absolute inset-0 h-full w-full"
      aria-hidden="true"
    >
      {coords && (
        <line
          ref={lineRef}
          x1={coords.x1}
          y1={coords.y1}
          x2={coords.x2}
          y2={coords.y2}
          stroke={STROKE}
          strokeWidth={1.25}
          strokeLinecap="round"
        />
      )}
      {!coords && (
        // Hidden placeholder so consumers/tests find the danger-red stroke
        // before anchors are measured (and in jsdom where layout may be 0x0).
        <line x1={0} y1={0} x2={1} y2={1} stroke={STROKE} strokeWidth={0} />
      )}
    </svg>
  );
}
