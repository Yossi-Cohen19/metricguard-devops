import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTickerClient, type TickerEvent } from '@/lib/ticker/sse-client';

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  url: string;
  withCredentials = false;
  readyState = 0;
  onopen: ((ev: Event) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  listeners = new Map<string, ((ev: MessageEvent) => void)[]>();
  closed = false;
  constructor(url: string) { this.url = url; FakeEventSource.instances.push(this); }
  addEventListener(type: string, cb: (ev: MessageEvent) => void) {
    const arr = this.listeners.get(type) ?? [];
    arr.push(cb);
    this.listeners.set(type, arr);
  }
  dispatch(type: string, data: string, lastEventId: string) {
    const ev = new MessageEvent(type, { data, lastEventId });
    (this.listeners.get(type) ?? []).forEach(cb => cb(ev));
  }
  close() { this.closed = true; }
}

describe('createTickerClient', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    FakeEventSource.instances = [];
    (globalThis as unknown as { EventSource: typeof FakeEventSource }).EventSource = FakeEventSource;
  });
  afterEach(() => { vi.useRealTimers(); });

  it('opens an EventSource against the supplied URL', () => {
    const client = createTickerClient({ url: '/api/ticker/stream', onTick: () => {} });
    client.start();
    expect(FakeEventSource.instances).toHaveLength(1);
    expect(FakeEventSource.instances[0].url).toBe('/api/ticker/stream');
    client.stop();
  });

  it('parses tick events and calls onTick with typed payload', () => {
    const received: TickerEvent[] = [];
    const client = createTickerClient({ url: '/api/ticker/stream', onTick: e => received.push(e) });
    client.start();
    FakeEventSource.instances[0].dispatch('tick', JSON.stringify({ atRiskDollars: 12500.25, timestamp: 1700000000000 }), '1');
    expect(received).toEqual([{ atRiskDollars: 12500.25, timestamp: 1700000000000, eventId: '1' }]);
    client.stop();
  });

  it('on error, reconnects with exponential backoff: 1s, 2s, 4s, 8s, capped 30s', () => {
    const client = createTickerClient({ url: '/api/ticker/stream', onTick: () => {} });
    client.start();
    const delays: number[] = [];
    for (let i = 0; i < 6; i++) {
      const src = FakeEventSource.instances.at(-1)!;
      src.onerror?.(new Event('error'));
      const before = FakeEventSource.instances.length;
      vi.runOnlyPendingTimers();
      const after = FakeEventSource.instances.length;
      expect(after).toBe(before + 1);
      delays.push(client.getLastBackoffMs());
    }
    expect(delays).toEqual([1000, 2000, 4000, 8000, 16000, 30000]);
    client.stop();
  });

  it('on successful tick, resets backoff to 1s on next error', () => {
    const client = createTickerClient({ url: '/api/ticker/stream', onTick: () => {} });
    client.start();
    FakeEventSource.instances[0].onerror?.(new Event('error'));
    vi.runOnlyPendingTimers();
    FakeEventSource.instances[0].onerror?.(new Event('error'));
    vi.runOnlyPendingTimers();
    expect(client.getLastBackoffMs()).toBe(2000);
    FakeEventSource.instances.at(-1)!.dispatch('tick', JSON.stringify({ atRiskDollars: 1, timestamp: 1 }), '99');
    FakeEventSource.instances.at(-1)!.onerror?.(new Event('error'));
    vi.runOnlyPendingTimers();
    expect(client.getLastBackoffMs()).toBe(1000);
    client.stop();
  });

  it('appends ?lastEventId=N on reconnect so server can resume', () => {
    const client = createTickerClient({ url: '/api/ticker/stream', onTick: () => {} });
    client.start();
    FakeEventSource.instances[0].dispatch('tick', JSON.stringify({ atRiskDollars: 1, timestamp: 1 }), '42');
    FakeEventSource.instances[0].onerror?.(new Event('error'));
    vi.runOnlyPendingTimers();
    expect(FakeEventSource.instances.at(-1)!.url).toContain('lastEventId=42');
    client.stop();
  });

  it('stop() closes the EventSource and cancels pending reconnect', () => {
    const client = createTickerClient({ url: '/api/ticker/stream', onTick: () => {} });
    client.start();
    FakeEventSource.instances[0].onerror?.(new Event('error'));
    client.stop();
    vi.runAllTimers();
    expect(FakeEventSource.instances).toHaveLength(1);
    expect(FakeEventSource.instances[0].closed).toBe(true);
  });
});
