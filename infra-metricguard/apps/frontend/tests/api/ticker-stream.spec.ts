import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as route from '@/app/api/ticker/stream/route';

describe('/api/ticker/stream', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('exports runtime=nodejs (Edge would silently sever at 30s — Spec §10 risk 4)', () => {
    expect(route.runtime).toBe('nodejs');
  });

  it('exports dynamic=force-dynamic so PPR does not try to prerender the stream', () => {
    expect(route.dynamic).toBe('force-dynamic');
  });

  it('GET returns Response with text/event-stream + no-cache headers', async () => {
    const req = new Request('http://localhost/api/ticker/stream', { method: 'GET' });
    const res = await route.GET(req as unknown as Request);
    expect(res.headers.get('content-type')).toMatch(/text\/event-stream/);
    expect(res.headers.get('cache-control')).toMatch(/no-cache/);
    expect(res.headers.get('connection')).toBe('keep-alive');
    expect(res.body).not.toBeNull();
    await res.body!.cancel();
  });

  it('first chunk arrives immediately with id: 1, atRiskDollars > 0', async () => {
    const req = new Request('http://localhost/api/ticker/stream', { method: 'GET' });
    const res = await route.GET(req as unknown as Request);
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    const { value } = await reader.read();
    const chunk = decoder.decode(value!);
    expect(chunk).toMatch(/^id: 1\n/);
    expect(chunk).toMatch(/event: tick\n/);
    expect(chunk).toMatch(/data: \{.*"atRiskDollars":\d+(\.\d+)?,.*"timestamp":\d+/);
    await reader.cancel();
  });

  it('honours lastEventId from request header — next id continues from N+1', async () => {
    const req = new Request('http://localhost/api/ticker/stream', {
      method: 'GET',
      headers: { 'last-event-id': '42' },
    });
    const res = await route.GET(req as unknown as Request);
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    const { value } = await reader.read();
    expect(decoder.decode(value!)).toMatch(/^id: 43\n/);
    await reader.cancel();
  });

  it('client AbortSignal stops the interval (no leaked emissions)', async () => {
    // jsdom's Request constructor rejects AbortSignal instances, so we
    // construct a minimal Request-like object that route.GET only reads
    // .headers and .signal from. This exercises the same abort wiring
    // (request.signal.addEventListener('abort', ...)) without the jsdom
    // interop bug.
    const ac = new AbortController();
    const fakeReq = {
      headers: new Headers(),
      signal: ac.signal,
    } as unknown as Request;
    const res = await route.GET(fakeReq);
    const reader = res.body!.getReader();
    await reader.read();
    ac.abort();
    // Let the abort listener (microtask) fire and close the controller.
    await Promise.resolve();
    await Promise.resolve();
    // Advance past several tick intervals; no further chunks must be emitted.
    vi.advanceTimersByTime(5000);
    const next = await reader.read();
    expect(next.done).toBe(true);
  });
});
