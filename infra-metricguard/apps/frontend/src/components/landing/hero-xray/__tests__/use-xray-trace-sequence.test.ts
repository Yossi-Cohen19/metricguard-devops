import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useXrayTraceSequence, XRAY_FINAL_PHASE, XRAY_PHASES } from '../use-xray-trace-sequence';

describe('useXrayTraceSequence', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('progresses idle → pulse_source → pulse_param → pulse_sink → critical_lit → cost_counted', () => {
    const { result } = renderHook(() =>
      useXrayTraceSequence({ reducedMotion: false, visible: true, key: 'go' }),
    );
    expect(result.current.phase).toBe('idle');
    act(() => { vi.advanceTimersByTime(140); });
    expect(result.current.phase).toBe('pulse_source');
    act(() => { vi.advanceTimersByTime(620); });
    expect(result.current.phase).toBe('pulse_param');
    act(() => { vi.advanceTimersByTime(620); });
    expect(result.current.phase).toBe('pulse_sink');
    act(() => { vi.advanceTimersByTime(720); });
    expect(result.current.phase).toBe('critical_lit');
    act(() => { vi.advanceTimersByTime(340); });
    expect(result.current.phase).toBe('cost_counted');
  });

  it('jumps to cost_counted synchronously when reducedMotion=true', () => {
    const { result } = renderHook(() =>
      useXrayTraceSequence({ reducedMotion: true, visible: true, key: 'go' }),
    );
    expect(result.current.phase).toBe('cost_counted');
  });

  it('stays at idle until visible=true', () => {
    const { result, rerender } = renderHook(
      ({ visible }) => useXrayTraceSequence({ reducedMotion: false, visible, key: 'go' }),
      { initialProps: { visible: false } },
    );
    act(() => { vi.advanceTimersByTime(3000); });
    expect(result.current.phase).toBe('idle');
    rerender({ visible: true });
    act(() => { vi.advanceTimersByTime(140); });
    expect(result.current.phase).toBe('pulse_source');
  });

  it('replays from pulse_source when key changes (tab switch)', () => {
    const { result, rerender } = renderHook(
      ({ key }) => useXrayTraceSequence({ reducedMotion: false, visible: true, key }),
      { initialProps: { key: 'go' } },
    );
    act(() => { vi.advanceTimersByTime(3000); });
    expect(result.current.phase).toBe('cost_counted');
    rerender({ key: 'py' });
    act(() => { vi.advanceTimersByTime(140); });
    expect(result.current.phase).toBe('pulse_source');
  });

  it('exports XRAY_FINAL_PHASE = "cost_counted"', () => {
    expect(XRAY_FINAL_PHASE).toBe('cost_counted');
  });

  it('exports XRAY_PHASES in canonical order', () => {
    expect(XRAY_PHASES).toEqual([
      'idle',
      'pulse_source',
      'pulse_param',
      'pulse_sink',
      'critical_lit',
      'cost_counted',
    ]);
  });
});
