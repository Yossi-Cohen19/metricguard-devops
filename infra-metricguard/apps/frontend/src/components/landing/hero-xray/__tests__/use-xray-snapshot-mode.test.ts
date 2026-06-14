import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useXraySnapshotMode } from '../use-xray-snapshot-mode';

function setSearch(search: string) {
  const url = new URL(`http://localhost/${search}`);
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { ...window.location, search: url.search },
  });
}

describe('useXraySnapshotMode', () => {
  beforeEach(() => { setSearch(''); });
  afterEach(() => { setSearch(''); });

  it('returns false when ?snapshot is absent', () => {
    const { result } = renderHook(() => useXraySnapshotMode());
    expect(result.current).toBe(false);
  });

  it('returns true on FIRST RENDER when ?snapshot=true (no effect flush)', () => {
    setSearch('?snapshot=true');
    const { result } = renderHook(() => useXraySnapshotMode());
    expect(result.current).toBe(true);
  });

  it('returns false for any other value (?snapshot=1)', () => {
    setSearch('?snapshot=1');
    const { result } = renderHook(() => useXraySnapshotMode());
    expect(result.current).toBe(false);
  });

  it('returns false for ?snapshot=yes', () => {
    setSearch('?snapshot=yes');
    const { result } = renderHook(() => useXraySnapshotMode());
    expect(result.current).toBe(false);
  });

  it('returns true with multiple params: ?lang=py&snapshot=true', () => {
    setSearch('?lang=py&snapshot=true');
    const { result } = renderHook(() => useXraySnapshotMode());
    expect(result.current).toBe(true);
  });
});
