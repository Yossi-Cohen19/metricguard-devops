// Spec 3 §4.1 row 10 — Detection Coverage band. The 36-pill cloud is demoted
// from the hero into a dedicated bottom band so it stops competing with the
// X-Ray hero (Increment 2) but stays indexable for SEO long-tail searches
// like `metricguard datadog support` / `metricguard otel`.

export const PLATFORMS: readonly string[] = [
  "Prometheus",
  "Datadog",
  "OpenTelemetry",
  "AWS CloudWatch",
  "GCP Cloud Monitoring",
  "Azure Monitor",
  "New Relic",
  "Honeycomb",
  "Splunk",
  "Dynatrace",
  "AppDynamics",
  "InfluxDB",
  "VictoriaMetrics",
  "Thanos",
  "Cortex",
  "Mimir",
  "M3",
  "OpenObserve",
  "Telegraf",
  "StatsD",
  "Micrometer",
  "Dropwizard Metrics",
  "prom-client (Node)",
  "prometheus-client (Python)",
  "Application Insights",
  "OTel Collector",
  "Grafana Agent",
  "Vector",
  "Fluent Bit",
  "Sentry",
  "Elastic APM",
  "Lightstep",
  "Wavefront",
  "PostHog",
  "Amplitude",
  "Segment",
];

export const LIVE_INTEGRATED = new Set<string>([
  "Datadog",
  "Prometheus",
  "AWS CloudWatch",
  "GCP Cloud Monitoring",
  "Azure Monitor",
]);

export function PlatformCoverageBand() {
  return (
    <section id="detection-coverage" className="relative border-b border-border mg-detection-coverage-ambient">
      <div className="mx-auto max-w-6xl px-4 py-20 md:px-6 md:py-24">
        <div className="mb-10 text-center">
          <h2 className="text-3xl font-semibold tracking-tight md:text-4xl">
            Detection Coverage
          </h2>
          <p className="mx-auto mt-3 max-w-2xl text-sm text-muted-foreground md:text-base">
            MetricGuard finds cardinality risk across {PLATFORMS.length}+ observability
            platforms. The five Live-API providers also feed runtime cardinality back into
            the scanner on Enterprise.
          </p>
        </div>
        <div
          aria-label={`Detection coverage across ${PLATFORMS.length} observability platforms`}
          className="mx-auto flex max-w-4xl flex-wrap items-center justify-center gap-2"
        >
          {PLATFORMS.map((p) => {
            const isLive = LIVE_INTEGRATED.has(p);
            return (
              <span
                key={p}
                data-platform-pill
                className={
                  isLive
                    ? 'rounded-full border border-emerald-500/40 bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-200 transition-colors hover:border-emerald-500/60 hover:bg-emerald-500/15'
                    : 'rounded-full border border-border/60 bg-card/40 px-3 py-1 text-xs font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:bg-primary/5 hover:text-foreground'
                }
              >
                {p}
                {isLive && (
                  <span
                    data-live-api-badge
                    className="ml-1.5 rounded bg-emerald-500/25 px-1 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-emerald-300"
                  >
                    Live API
                  </span>
                )}
              </span>
            );
          })}
        </div>
        <p className="mx-auto mt-6 max-w-2xl text-center text-xs text-muted-foreground/70">
          Live API on Enterprise: cardinality + pricing pulled from
          Datadog · Prometheus · CloudWatch · GCP Monitoring · Azure Monitor. The remaining{" "}
          {PLATFORMS.length - LIVE_INTEGRATED.size} ship as static SDK-call detection.
        </p>
      </div>
    </section>
  );
}
