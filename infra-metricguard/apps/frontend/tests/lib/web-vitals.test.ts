import { describe, it, expect, vi, beforeEach } from 'vitest';
import { reportWebVital, type RumMetric } from '@/lib/analytics/web-vitals';

describe('lib/analytics/web-vitals — RUM reporter (Spec §9.2)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    // jsdom doesn't ship sendBeacon
    // @ts-expect-error — augment for test
    navigator.sendBeacon = vi.fn(() => true);
  });

  it('posts LCP via sendBeacon when available', () => {
    const metric: RumMetric = {
      name: 'LCP',
      value: 1234,
      id: 'v3-1700000000000-1234567890',
      rating: 'good',
      delta: 1234,
      navigationType: 'navigate',
    };
    reportWebVital(metric, { endpoint: '/api/vitals' });
    expect(navigator.sendBeacon).toHaveBeenCalledTimes(1);
    const [url, payload] = (navigator.sendBeacon as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(url).toBe('/api/vitals');
    const body = JSON.parse(payload as string);
    expect(body.name).toBe('LCP');
    expect(body.value).toBe(1234);
    expect(body.rating).toBe('good');
  });

  it('falls back to fetch with keepalive when sendBeacon missing', async () => {
    // @ts-expect-error — remove for fallback path
    delete navigator.sendBeacon;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 204 }));
    const metric: RumMetric = {
      name: 'INP',
      value: 142,
      id: 'v3-1700000000000-9999999999',
      rating: 'good',
      delta: 142,
      navigationType: 'navigate',
    };
    reportWebVital(metric);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [, init] = fetchSpy.mock.calls[0];
    expect(init?.method).toBe('POST');
    expect((init as RequestInit & { keepalive?: boolean }).keepalive).toBe(true);
  });

  it('silently no-ops on transport errors (must never throw to React)', () => {
    // @ts-expect-error — remove for fallback path
    delete navigator.sendBeacon;
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('network'));
    expect(() =>
      reportWebVital({
        name: 'CLS',
        value: 0.03,
        id: 'v3-x',
        rating: 'good',
        delta: 0.03,
        navigationType: 'navigate',
      }),
    ).not.toThrow();
  });
});
