import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { reportWebVital, type RumMetric } from '@/lib/analytics/web-vitals';

describe('lib/analytics/web-vitals — RUM reporter (Spec §9.2)', () => {
  // Audit batch rank=31 — transport is opt-in. These tests set
  // NEXT_PUBLIC_RUM_ENABLED='1' so they exercise the emit path; the
  // off-by-default behaviour gets its own test below.
  const ORIGINAL_RUM_ENV = process.env.NEXT_PUBLIC_RUM_ENABLED;

  beforeEach(() => {
    vi.restoreAllMocks();
    process.env.NEXT_PUBLIC_RUM_ENABLED = '1';
    // jsdom doesn't ship sendBeacon
    // @ts-expect-error — augment for test
    navigator.sendBeacon = vi.fn(() => true);
  });

  afterEach(() => {
    if (ORIGINAL_RUM_ENV === undefined) {
      delete process.env.NEXT_PUBLIC_RUM_ENABLED;
    } else {
      process.env.NEXT_PUBLIC_RUM_ENABLED = ORIGINAL_RUM_ENV;
    }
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

  // Audit batch rank=31 — opt-in gate. When NEXT_PUBLIC_RUM_ENABLED !== '1'
  // the reporter must NOT call sendBeacon or fetch, so the /api/vitals
  // route (which is not yet implemented — Loki/Prom sink batch) never
  // receives spurious POSTs.
  it('does not emit when NEXT_PUBLIC_RUM_ENABLED is unset', () => {
    delete process.env.NEXT_PUBLIC_RUM_ENABLED;
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    reportWebVital({
      name: 'LCP',
      value: 1234,
      id: 'v3-1700000000000-1234567890',
      rating: 'good',
      delta: 1234,
      navigationType: 'navigate',
    });
    expect(navigator.sendBeacon).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('does not emit when NEXT_PUBLIC_RUM_ENABLED is "0"', () => {
    process.env.NEXT_PUBLIC_RUM_ENABLED = '0';
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    reportWebVital({
      name: 'INP',
      value: 142,
      id: 'v3-1700000000000-9999999999',
      rating: 'good',
      delta: 142,
      navigationType: 'navigate',
    });
    expect(navigator.sendBeacon).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
