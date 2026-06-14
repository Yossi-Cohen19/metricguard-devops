import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useSeeItRunSequence } from '../use-see-it-run-sequence';

describe('useSeeItRunSequence', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('starts idle and advances through all phases over time', () => {
    const { result } = renderHook(() => useSeeItRunSequence({ reducedMotion: false }));
    expect(result.current.phase).toBe(0);
    act(() => { vi.advanceTimersByTime(10_000); });
    expect(result.current.phase).toBe(5);
    expect(result.current.isComplete).toBe(true);
  });

  it('jumps straight to final phase when reducedMotion=true (no timers)', () => {
    const { result } = renderHook(() => useSeeItRunSequence({ reducedMotion: true }));
    expect(result.current.phase).toBe(5);
    expect(result.current.isComplete).toBe(true);
  });

  it('jumps to final phase when reducedMotion flips true after initial render (?snapshot=true)', () => {
    const { result, rerender } = renderHook(
      ({ reducedMotion }) => useSeeItRunSequence({ reducedMotion }),
      { initialProps: { reducedMotion: false } },
    );
    expect(result.current.phase).toBe(0);
    rerender({ reducedMotion: true });
    expect(result.current.phase).toBe(5);
    expect(result.current.isComplete).toBe(true);
  });
});
