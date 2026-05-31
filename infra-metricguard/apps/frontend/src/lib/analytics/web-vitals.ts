/**
 * RUM reporter — Spec §9.2.
 *
 * Posts Core Web Vitals (LCP / INP / CLS / FCP / TTFB) to the
 * MetricGuard SaaS backend so we can alert on p75 INP > 175ms and
 * LCP > 2.2s BEFORE breaching Google's green thresholds (200ms / 2.5s).
 *
 * Transport priority:
 *   1. navigator.sendBeacon (preferred — survives page unload)
 *   2. fetch(..., { keepalive: true }) (fallback — also survives unload)
 *
 * MUST be a pure transport: never throws, never blocks React commits,
 * never imports React.
 */

export type RumMetricName = 'LCP' | 'INP' | 'CLS' | 'FCP' | 'TTFB';

export interface RumMetric {
  name: RumMetricName | string;
  value: number;
  id: string;
  rating: 'good' | 'needs-improvement' | 'poor';
  delta: number;
  navigationType: string;
}

export interface ReportOptions {
  endpoint?: string;
}

const DEFAULT_ENDPOINT = '/api/vitals';

export function reportWebVital(metric: RumMetric, opts: ReportOptions = {}): void {
  const endpoint = opts.endpoint ?? DEFAULT_ENDPOINT;
  const payload = JSON.stringify({
    name: metric.name,
    value: metric.value,
    rating: metric.rating,
    delta: metric.delta,
    id: metric.id,
    navigationType: metric.navigationType,
    href: typeof location !== 'undefined' ? location.pathname : undefined,
    ts: Date.now(),
  });

  try {
    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      navigator.sendBeacon(endpoint, payload);
      return;
    }
    void fetch(endpoint, {
      method: 'POST',
      body: payload,
      headers: { 'content-type': 'application/json' },
      keepalive: true,
    }).catch(() => {
      /* swallow — RUM must never throw to React */
    });
  } catch {
    /* swallow — RUM must never throw to React */
  }
}
