import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { ActivityFeed } from '@/components/live/activity-feed.client';

let warnSpy: ReturnType<typeof vi.spyOn>;
let sourceInstances: Array<{ closed: boolean; onmessage: ((e: MessageEvent) => void) | null; onerror: ((e: Event) => void) | null }> = [];

beforeEach(() => {
  warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  sourceInstances = [];
  class FakeEventSource {
    closed = false;
    onmessage: ((e: MessageEvent) => void) | null = null;
    onerror: ((e: Event) => void) | null = null;
    constructor() {
      sourceInstances.push(this);
    }
    close() {
      this.closed = true;
    }
  }
  // @ts-expect-error test double
  globalThis.EventSource = FakeEventSource;
});

afterEach(() => {
  warnSpy.mockRestore();
  cleanup();
});

describe('ActivityFeed SSE flag gate', () => {
  it('does NOT open an EventSource when NEXT_PUBLIC_ENABLE_SSE is unset/falsey', () => {
    vi.stubEnv('NEXT_PUBLIC_ENABLE_SSE', '');
    render(<ActivityFeed streamUrl="/api/activity/stream" />);
    expect(sourceInstances).toHaveLength(0);
    vi.unstubAllEnvs();
  });

  it('opens EventSource when flag is `1`', () => {
    vi.stubEnv('NEXT_PUBLIC_ENABLE_SSE', '1');
    render(<ActivityFeed streamUrl="/api/activity/stream" />);
    expect(sourceInstances).toHaveLength(1);
    vi.unstubAllEnvs();
  });

  it('swallows onerror events silently — no console.warn spam', () => {
    vi.stubEnv('NEXT_PUBLIC_ENABLE_SSE', '1');
    render(<ActivityFeed streamUrl="/api/activity/stream" />);
    sourceInstances[0]!.onerror?.(new Event('error'));
    expect(warnSpy).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });
});
