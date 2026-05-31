import { describe, it, expect } from 'vitest';
import { DURATION, EASE, SPRING, fadeInUp, staggerContainer } from '@/lib/motion';

describe('lib/motion — Spec 1 §8.2 design tokens', () => {
  it('exposes 5 named durations in seconds (Framer Motion units)', () => {
    expect(DURATION.instant).toBe(0.05);
    expect(DURATION.fast).toBe(0.12);
    expect(DURATION.base).toBe(0.2);
    expect(DURATION.slow).toBe(0.32);
    expect(DURATION.slowest).toBe(0.48);
  });

  it('exposes 5 cubic-bezier easings as 4-tuple arrays', () => {
    expect(EASE.outQuart).toEqual([0.25, 1, 0.5, 1]);
    expect(EASE.inQuart).toEqual([0.5, 0, 0.75, 0]);
    expect(EASE.inOutQuart).toEqual([0.76, 0, 0.24, 1]);
    expect(EASE.snap).toEqual([0.32, 0.72, 0, 1]);
    expect(EASE.standard).toEqual([0.4, 0, 0.2, 1]);
  });

  it('exposes the two spring configs from Spec 1 §8.2', () => {
    expect(SPRING.soft).toEqual({ type: 'spring', stiffness: 220, damping: 30, mass: 1 });
    expect(SPRING.snappy).toEqual({ type: 'spring', stiffness: 400, damping: 38, mass: 1 });
  });

  it('fadeInUp variant uses DURATION.base and EASE.outQuart', () => {
    expect(fadeInUp.hidden).toEqual({ opacity: 0, y: 8 });
    expect(fadeInUp.visible).toEqual({
      opacity: 1,
      y: 0,
      transition: { duration: 0.2, ease: [0.25, 1, 0.5, 1] },
    });
  });

  it('staggerContainer caps at 6 children × 40ms = 240ms total (Spec 1 §8.2)', () => {
    expect(staggerContainer.visible.transition.staggerChildren).toBe(0.04);
    expect(staggerContainer.visible.transition.delayChildren).toBe(0.08);
  });
});
