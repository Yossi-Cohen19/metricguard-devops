import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import {
  useSourceToSinkSequence,
  S2S_STEP_MS,
  S2S_FINAL_STEP,
} from "../use-source-to-sink-sequence";

describe("useSourceToSinkSequence", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("jumps straight to the final step when reducedMotion=true", () => {
    const { result } = renderHook(() =>
      useSourceToSinkSequence({ reducedMotion: true, visible: true, replayKey: 0 }),
    );
    expect(result.current.step).toBe(S2S_FINAL_STEP);
    expect(result.current.isFinal).toBe(true);
  });

  it("stays at step 0 until visible=true", () => {
    const { result, rerender } = renderHook(
      ({ visible }) =>
        useSourceToSinkSequence({ reducedMotion: false, visible, replayKey: 0 }),
      { initialProps: { visible: false } },
    );
    act(() => vi.advanceTimersByTime(5000));
    expect(result.current.step).toBe(0);
    rerender({ visible: true });
    act(() => vi.advanceTimersByTime(S2S_STEP_MS));
    expect(result.current.step).toBe(1);
  });

  it("advances one step per interval up to the final step, then stops", () => {
    const { result } = renderHook(() =>
      useSourceToSinkSequence({ reducedMotion: false, visible: true, replayKey: 0 }),
    );
    expect(result.current.step).toBe(0);
    for (let i = 1; i <= S2S_FINAL_STEP; i++) {
      act(() => vi.advanceTimersByTime(S2S_STEP_MS));
      expect(result.current.step).toBe(i);
    }
    expect(result.current.isFinal).toBe(true);
    act(() => vi.advanceTimersByTime(S2S_STEP_MS * 3));
    expect(result.current.step).toBe(S2S_FINAL_STEP);
  });

  it("replays from step 0 when replayKey changes", () => {
    const { result, rerender } = renderHook(
      ({ replayKey }) =>
        useSourceToSinkSequence({ reducedMotion: false, visible: true, replayKey }),
      { initialProps: { replayKey: 0 } },
    );
    act(() => vi.advanceTimersByTime(S2S_STEP_MS * S2S_FINAL_STEP));
    expect(result.current.isFinal).toBe(true);
    rerender({ replayKey: 1 });
    expect(result.current.step).toBe(0);
    act(() => vi.advanceTimersByTime(S2S_STEP_MS));
    expect(result.current.step).toBe(1);
  });
});
