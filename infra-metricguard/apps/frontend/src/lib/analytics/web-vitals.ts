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

// Audit batch rank=31 — RUM transport is now opt-in. The /api/vitals
// route is not implemented yet (the Loki/Prometheus sink lands in a
// separate observability batch), so every page emitting a beacon to it
// produced a noisy POST that 404s on marketing routes and 405s on the
// dashboard, polluting browser DevTools and pod access logs. Gate every
// emit on NEXT_PUBLIC_RUM_ENABLED='1' so the reporter is a clean no-op
// until the sink lands. The mount in app/layout.tsx is intentionally
// retained — it's a single mount per RootLayout. The two occurrences
// (lines 58 + 75) are mutually-exclusive branches of the ternary that
// chooses between Clerk-wrapped and non-Clerk-wrapped body trees; only
// one ever renders at runtime, so this is NOT the "double mount" the
// audit estimate suggested.
function rumEnabled(): boolean {
  return (
    typeof process !== 'undefined' &&
    process.env?.NEXT_PUBLIC_RUM_ENABLED === '1'
  );
}

export function reportWebVital(metric: RumMetric, opts: ReportOptions = {}): void {
  if (!rumEnabled()) return;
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
