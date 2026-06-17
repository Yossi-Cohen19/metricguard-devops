import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import { hasReducedMotionListener, prefersReducedMotion } from 'motion-dom';
import { CountUpValue } from '../count-up-value.client';

// D3 — KPI count-up island. useCountUp ramps 0 -> target via rAF over
// durationMs, and snaps to target under prefers-reduced-motion. We reuse the
// canonical motion test harness from tests/lib/motion/use-count-up.test.ts:
// stub matchMedia + reset motion-dom's lazy reduced-motion cache, and drive
// rAF off a setTimeout-backed fake clock.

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
  // useReducedMotion() call (motion-dom caches these at module scope).
  hasReducedMotionListener.current = false;
  prefersReducedMotion.current = null;
}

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

describe('CountUpValue', () => {
  beforeEach(() => {
    setReducedMotion(false);
    vi.useFakeTimers();
    stubAnimationFrame();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('renders 0 on first render then ramps to the locale-formatted target', () => {
    render(<CountUpValue value={1240} durationMs={320} />);
    // First render — before any rAF tick fires — value is 0 (matches SSR's 0,
    // so no hydration mismatch).
    expect(screen.getByText('0')).toBeInTheDocument();

    // Advance past durationMs — the eased ramp clamps to t=1 = target.
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(screen.getByText('1,240')).toBeInTheDocument();
  });

  it('snaps straight to the target under prefers-reduced-motion (static final state)', () => {
    setReducedMotion(true);
    render(<CountUpValue value={1240} durationMs={320} />);
    // No animation — first render already shows the formatted target. This is
    // the static final state pinned for reduced-motion.
    expect(screen.getByText('1,240')).toBeInTheDocument();
  });
});
