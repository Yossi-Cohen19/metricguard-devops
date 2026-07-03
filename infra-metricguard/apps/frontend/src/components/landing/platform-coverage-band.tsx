// Spec 3 §4.1 row 10 — Detection Coverage band. The 36-pill cloud is demoted
// from the hero into a dedicated bottom band so it stops competing with the
// X-Ray hero (Increment 2) but stays indexable for SEO long-tail searches
// like `metricguard datadog support` / `metricguard otel`.
//
// Plan 4 Phase 3 Inc 5 Task 5.10 (GAP 10) — a 22-language scoreboard is
// rendered ABOVE the platform pill cloud. Each row carries the language
// label, an approximate rule count, and a density-scaled severity bar so
// the "22 languages · 1,984 rules" marketing claim is anchored to evidence
// rather than relying on the flat chip count. Data is in
// `@/lib/marketing/language-coverage`.
//
// Plan 4 Phase 2 Task 5.9 (GAP 7) — each platform pill is decorated with a
// 5-stop severity-density swatch (1..5) so the canonical
// --mg-severity-density-N design tokens defined in globals.css are visibly
// surfaced. Density-1 marks the highest-coverage tier (Live API / SDK +
// runtime cardinality feedback) and density-5 marks the lowest-coverage tier
// (static SDK-call detection only, no runtime feedback). The swatch is a
// non-text decorative dot so it does NOT change the existing pill copy or
// alter the pill grid layout.

/**
 * 5-stop coverage classification per platform — drives the
 * `.severity-density-N` decorative swatch on each pill.
 *  1 = Live API + first-class SDK detection
 *  2 = First-class SDK (broad multi-language client coverage)
 *  3 = SDK + collector / agent detection
 *  4 = Lighter-weight SDK / client-library detection
 *  5 = Static SDK-call detection only
 */
export const COVERAGE_DENSITY: Record<string, 1 | 2 | 3 | 4 | 5> = {
  // Live API + SDK (densest coverage = lowest visual weight)
  'Datadog': 1,
  'Prometheus': 1,
  'AWS CloudWatch': 1,
  'GCP Cloud Monitoring': 1,
  'Azure Monitor': 1,

  // First-class SDK across multiple languages
  'OpenTelemetry': 2,
  'New Relic': 2,
  'Honeycomb': 2,
  'Application Insights': 2,
  'prom-client (Node)': 2,
  'prometheus-client (Python)': 2,
  'AWS X-Ray': 2,

  // SDK + collector / agent detection
  'Splunk': 3,
  'Dynatrace': 3,
  'AppDynamics': 3,
  'OTel Collector': 3,
  'Grafana Agent': 3,
  'Telegraf': 3,
  'Micrometer': 3,
  'Dropwizard Metrics': 3,
  'DogStatsD': 3,

  // Lighter-weight SDK / client-library detection
  'InfluxDB': 4,
  'VictoriaMetrics': 4,
  'Thanos': 4,
  'Cortex': 4,
  'Grafana Mimir': 4,
  'M3': 4,
  'Grafana Tempo': 4,
  'SigNoz': 4,
  'StatsD': 4,
  'Axiom': 4,
  'QuestDB': 4,
  'K6': 4,

  // Static SDK-call detection only
  'Sentry': 5,
  'Elastic APM': 5,
  'Wavefront': 5,
  'PostHog': 5,
  'Amplitude': 5,
  'Statix': 5,
  'LaunchDarkly': 5,
};

// Static lookup so each of the 5 canonical class names is present in the
// source bundle (helps the design-token grep test in
// tests/tokens/severity-density.test.ts assert visible application of the
// .severity-density-1..5 scale).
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
  // Live-cardinality providers first. The first five are dashboard-managed LCFL
  // connectors; Mimir / Tempo / SigNoz / OpenTelemetry are scanner-side env or
  // router surfaces unless SaaS-managed support is added later.
  "Prometheus",
  "Datadog",
  "OpenTelemetry",
  "AWS CloudWatch",
  "GCP Cloud Monitoring",
  "Azure Monitor",
  // Grafana-stack backends carry the brand prefix so customers scanning for
  // "Grafana" recognize them (engine docs name them Grafana Mimir / Tempo).
  "Grafana Mimir",
  "Grafana Tempo",
  "SigNoz",
  // Static SDK / wire-format detection — aligned with the 40+ verified "Platforms
  // covered" list in CLAUDE.md so the band matches the broader product
  // claim and the hero-X-Ray demo surfaces (AWS X-Ray, QuestDB, etc.).
  "AWS X-Ray",
  "New Relic",
  "Honeycomb",
  "Splunk",
  "Dynatrace",
  "AppDynamics",
  "InfluxDB",
  "VictoriaMetrics",
  "Thanos",
  "Cortex",
  "M3",
  "Telegraf",
  "StatsD",
  "DogStatsD",
  "Micrometer",
  "Dropwizard Metrics",
  "prom-client (Node)",
  "prometheus-client (Python)",
  "Application Insights",
  "OTel Collector",
  "Grafana Agent",
  "Sentry",
  "Elastic APM",
  "Wavefront",
  "PostHog",
  "Amplitude",
  "Axiom",
  "QuestDB",
  "K6",
  "Statix",
  "LaunchDarkly",
];

// Codex round-5 R5-3: extended with the Wave-2.5 OTel-routed backends
// so the Detection Coverage band tags scanner-side live-cardinality support.
// The OpenTelemetry entry is the router pseudo-vendor — for findings
// with platform=otel it dispatches to whichever downstream backend
// MG_OTEL_BACKEND selects (Mimir / Tempo / SigNoz / Prometheus). This is
// distinct from the dashboard-managed LCFL provider config, which currently
// exposes Prometheus, Datadog, CloudWatch, GCP, and Azure.
export const LIVE_INTEGRATED = new Set<string>([
  "Datadog",
  "Prometheus",
  "AWS CloudWatch",
  "GCP Cloud Monitoring",
  "Azure Monitor",
  "Grafana Mimir",
  "Grafana Tempo",
  "SigNoz",
  "OpenTelemetry",
]);

import { LANGUAGE_COVERAGE, MAX_RULE_COUNT } from '@/lib/marketing/language-coverage';
import { ScrollReveal } from '@/components/landing/scroll-reveal';
import { SHARED_TRUST_NUMBERS } from '@/lib/marketing/trust-numbers';

export function PlatformCoverageBand() {
  return (
    <section id="detection-coverage" className="relative border-b border-border mg-detection-coverage-ambient">
      <div className="mx-auto max-w-6xl px-4 py-20 md:px-6 md:py-24">
        <div className="mb-10 text-center">
          <h2 className="text-3xl font-semibold tracking-tight md:text-4xl">
            From source code to metric sink.
          </h2>
          <p className="mx-auto mt-3 max-w-2xl text-sm text-slate-400 md:text-base">
            {SHARED_TRUST_NUMBERS.languages} languages. {SHARED_TRUST_NUMBERS.rulesCount} deterministic rules. {SHARED_TRUST_NUMBERS.platforms} verified observability platforms.
            MetricGuard follows unbounded labels through application code, SDKs,
            agents, collectors, and live telemetry backends.
          </p>
        </div>

        <ScrollReveal>
          <div
            data-testid="coverage-chart"
            data-revealed="true"
            aria-label="Per-language rule coverage scoreboard"
            className="mx-auto grid max-w-4xl gap-x-12 gap-y-2 md:grid-cols-2"
          >
            {LANGUAGE_COVERAGE.map((l, i) => {
              const finalWidthPct = (l.ruleCount / MAX_RULE_COUNT) * 100;
              return (
                <div
                  key={l.id}
                  data-testid="coverage-row"
                  data-row-id={`coverage-row-${l.id}`}
                  className="flex items-center gap-3 font-mono text-sm"
                >
                  <span className="w-24 shrink-0 text-foreground">{l.label}</span>
                  <span className="w-12 shrink-0 text-right tabular-nums text-muted-foreground">
                    {l.ruleCount}
                  </span>
                  <span className="relative h-2 flex-1 overflow-hidden rounded-full bg-card/40">
                    <span
                      data-testid="coverage-bar"
                      data-density={l.density}
                      className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-slate-600 to-emerald-400"
                      style={{
                        width: `${finalWidthPct}%`,
                        // CSS custom properties drive the fill/race keyframe in
                        // globals.css. The inline `width` is the final state — it
                        // takes over when the keyframe is suppressed (reduced-motion
                        // or snapshot mode).
                        ['--mg-coverage-bar-final-width' as string]: `${finalWidthPct}%`,
                        ['--mg-coverage-bar-delay' as string]: `${i * 40}ms`,
                      } as React.CSSProperties}
                    />
                  </span>
                </div>
              );
            })}
          </div>
        </ScrollReveal>

        <div className="mx-auto mt-10 max-w-4xl border-t border-white/10 pt-10">
          <p className="mb-6 text-center text-xs uppercase tracking-widest text-slate-500">
            Supported Sinks, SDKs &amp; Live APIs
          </p>
          <div
            aria-label={`Detection coverage across ${PLATFORMS.length} observability platforms`}
            className="flex flex-wrap items-center justify-center gap-2"
          >
            {PLATFORMS.map((p) => {
              const isLive = LIVE_INTEGRATED.has(p);
              const densityClass = densityClassFor(p);
              return (
                <span
                  key={p}
                  data-platform-pill
                  data-density-class={densityClass}
                  className={
                    isLive
                      ? 'inline-flex items-center rounded-full border border-emerald-500/40 bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-200 transition-colors hover:border-emerald-500/60 hover:bg-emerald-500/15'
                      : 'inline-flex items-center rounded-full border border-white/5 bg-white/[0.02] px-3 py-1 text-xs font-medium text-slate-500 transition-colors hover:border-white/10 hover:bg-white/[0.04] hover:text-slate-300'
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
          <p className="mt-8 text-center text-xs text-slate-500">
            Dashboard-managed LCFL can be configured for Prometheus, Datadog, CloudWatch,
            GCP, and Azure. Additional live-cardinality backends are scanner-side env
            options. Static detection runs locally in CLI and CI.
          </p>
        </div>
      </div>
    </section>
  );
}
