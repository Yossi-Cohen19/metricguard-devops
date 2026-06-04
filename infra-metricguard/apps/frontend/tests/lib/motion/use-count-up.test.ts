import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { hasReducedMotionListener, prefersReducedMotion } from 'motion-dom';
import { useCountUp } from '@/lib/motion/use-count-up';

// Plan 4 Phase 2 Task 8.6 — useCountUp hook test.
//
// The hook samples EASE.outQuart at requestAnimationFrame intervals over a
// configurable duration (default 320ms — DURATION.slow). The display value
// rolls from 0 to `target` and is integer-rounded so the rendered text is
// stable (`Math.round`). prefers-reduced-motion snaps to `target` on first
// render — no animation.

function setReducedMotion(value: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((q: string) => ({
      matches: q.includes('prefers-reduced-motion') && value,
      media: q,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
  // Force motion's lazy init to re-read matchMedia on the next
  // useReducedMotion() call (same pattern bundle-card-hover.test.tsx uses).
  hasReducedMotionListener.current = false;
  prefersReducedMotion.current = null;
}

// jsdom's requestAnimationFrame polyfill barely advances time under
// vi.useFakeTimers() (DOMHighResTimeStamp moves ~0.002ms per call), so we
// stub rAF with a setTimeout-driven scheduler whose timestamps DO follow
// the fake clock. This is the standard pattern for testing animation hooks
// in a jsdom environment.
function stubAnimationFrame() {
  let nextId = 1;
  const handles = new Map<number, ReturnType<typeof setTimeout>>();
  const FRAME_MS = 16;
  let clock = 0;
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    const id = nextId++;
    const handle = setTimeout(() => {
      clock += FRAME_MS;
      handles.delete(id);
      cb(clock);
    }, FRAME_MS);
    handles.set(id, handle);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => {
    const handle = handles.get(id);
    if (handle) {
      clearTimeout(handle);
      handles.delete(id);
    }
  });
}

describe('useCountUp hook', () => {
  beforeEach(() => {
    setReducedMotion(false);
    vi.useFakeTimers();
    stubAnimationFrame();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('starts at 0 then animates to target over durationMs (default 320ms)', () => {
    const { result } = renderHook(() =>
      useCountUp(5000, { durationMs: 320, easing: 'outQuart' }),
    );

    // First render — before any rAF tick fires — value is 0.
    expect(result.current).toBe(0);

    // Advance well past 320ms — rAF tick(s) will run and clamp to t=1.
    act(() => {
      vi.advanceTimersByTime(500);
    });

    expect(result.current).toBe(5000);
  });

  it('returns an integer (Math.round) at every sample', () => {
    const { result } = renderHook(() =>
      useCountUp(5200, { durationMs: 320, easing: 'outQuart' }),
    );

    // First-frame value is 0 — trivially integer.
    expect(Number.isInteger(result.current)).toBe(true);

    // Step partway in — value should still be an integer.
    act(() => {
      vi.advanceTimersByTime(160);
    });
    expect(Number.isInteger(result.current)).toBe(true);

    // Final frame.
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(result.current).toBe(5200);
    expect(Number.isInteger(result.current)).toBe(true);
  });

  it('snaps to target on first render when prefers-reduced-motion is active', () => {
    setReducedMotion(true);

    const { result } = renderHook(() =>
      useCountUp(5000, { durationMs: 320, easing: 'outQuart' }),
    );

    // No animation — first render already shows the target.
    expect(result.current).toBe(5000);
  });
});
