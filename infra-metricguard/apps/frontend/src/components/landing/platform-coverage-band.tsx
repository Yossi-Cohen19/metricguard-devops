/**
 * Platform-only restore of the former Detection Coverage band. The language
 * scoreboard intentionally stays deleted; this section keeps the observability
 * platform pill cloud and Live API badges.
 */

export const COVERAGE_DENSITY: Record<string, 1 | 2 | 3 | 4 | 5> = {
  Datadog: 1,
  Prometheus: 1,
  'AWS CloudWatch': 1,
  'GCP Cloud Monitoring': 1,
  'Azure Monitor': 1,
  OpenTelemetry: 2,
  'New Relic': 2,
  Honeycomb: 2,
  'Application Insights': 2,
  'prom-client (Node)': 2,
  'prometheus-client (Python)': 2,
  'AWS X-Ray': 2,
  Splunk: 3,
  Dynatrace: 3,
  AppDynamics: 3,
  'OTel Collector': 3,
  'Grafana Agent': 3,
  Telegraf: 3,
  Micrometer: 3,
  'Dropwizard Metrics': 3,
  DogStatsD: 3,
  InfluxDB: 4,
  VictoriaMetrics: 4,
  Thanos: 4,
  Cortex: 4,
  'Grafana Mimir': 4,
  M3: 4,
  'Grafana Tempo': 4,
  SigNoz: 4,
  StatsD: 4,
  Axiom: 4,
  QuestDB: 4,
  K6: 4,
  Sentry: 5,
  'Elastic APM': 5,
  Wavefront: 5,
  PostHog: 5,
  Amplitude: 5,
  Statix: 5,
  LaunchDarkly: 5,
};

export const DENSITY_CLASS_BY_TIER: Record<1 | 2 | 3 | 4 | 5, string> = {
  1: 'severity-density-1',
  2: 'severity-density-2',
  3: 'severity-density-3',
  4: 'severity-density-4',
  5: 'severity-density-5',
};

export function densityClassFor(platform: string): string {
  const tier = COVERAGE_DENSITY[platform] ?? 3;
  return DENSITY_CLASS_BY_TIER[tier];
}

export const PLATFORMS: readonly string[] = [
  'Prometheus',
  'Datadog',
  'OpenTelemetry',
  'AWS CloudWatch',
  'GCP Cloud Monitoring',
  'Azure Monitor',
  'Grafana Mimir',
  'Grafana Tempo',
  'SigNoz',
  'AWS X-Ray',
  'New Relic',
  'Honeycomb',
  'Splunk',
  'Dynatrace',
  'AppDynamics',
  'InfluxDB',
  'VictoriaMetrics',
  'Thanos',
  'Cortex',
  'M3',
  'Telegraf',
  'StatsD',
  'DogStatsD',
  'Micrometer',
  'Dropwizard Metrics',
  'prom-client (Node)',
  'prometheus-client (Python)',
  'Application Insights',
  'OTel Collector',
  'Grafana Agent',
  'Sentry',
  'Elastic APM',
  'Wavefront',
  'PostHog',
  'Amplitude',
  'Axiom',
  'QuestDB',
  'K6',
  'Statix',
  'LaunchDarkly',
];

export const LIVE_INTEGRATED = new Set<string>([
  'Datadog',
  'Prometheus',
  'AWS CloudWatch',
  'GCP Cloud Monitoring',
  'Azure Monitor',
  'Grafana Mimir',
  'Grafana Tempo',
  'SigNoz',
  'OpenTelemetry',
]);

export function PlatformCoverageBand() {
  return (
    <section
      id="detection-coverage"
      data-testid="platform-coverage-band"
      className="relative border-b border-border mg-detection-coverage-ambient"
    >
      <div className="mx-auto max-w-6xl px-4 py-20 md:px-6 md:py-24">
        <div className="mx-auto max-w-4xl">
          <div className="mb-10 text-center">
            <h2 className="text-3xl font-semibold tracking-tight md:text-4xl">
              From source code to metric sink.
            </h2>
            <p className="mx-auto mt-3 max-w-2xl text-sm text-slate-400 md:text-base">
              22 languages. 40 verified observability platforms. MetricGuard follows
              unbounded labels through application code, SDKs, agents, collectors,
              and live telemetry backends.
            </p>
          </div>

          <div className="border-t border-white/10 pt-10">
            <p className="mb-6 text-center text-xs uppercase tracking-widest text-slate-500">
              Supported Sinks, SDKs &amp; Live APIs
            </p>

            <div
              aria-label={`Detection coverage across ${PLATFORMS.length} observability platforms`}
              className="flex flex-wrap items-center justify-center gap-2"
            >
              {PLATFORMS.map((platform) => {
                const isLive = LIVE_INTEGRATED.has(platform);
                const densityClass = densityClassFor(platform);
                return (
                  <span
                    key={platform}
                    data-platform-pill
                    data-density-class={densityClass}
                    className={
                      isLive
                        ? 'inline-flex items-center rounded-full border border-emerald-500/40 bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-200 transition-colors hover:border-emerald-500/60 hover:bg-emerald-500/15'
                        : 'inline-flex items-center rounded-full border border-white/5 bg-white/[0.02] px-3 py-1 text-xs font-medium text-slate-500 transition-colors hover:border-white/10 hover:bg-white/[0.04] hover:text-slate-300'
                    }
                  >
                    {platform}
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
            <p className="mt-8 text-center text-xs text-slate-500">
              Dashboard-managed LCFL can be configured for Prometheus, Datadog,
              CloudWatch, GCP, Azure, Grafana Mimir, Grafana Tempo, and SigNoz.
              Static detection runs locally in CLI and CI.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
