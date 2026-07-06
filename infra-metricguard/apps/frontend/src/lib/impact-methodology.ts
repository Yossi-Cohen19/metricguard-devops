export const IMPACT_METHOD_VERIFIED_DATE = "2026-07-06";

export type ImpactArchetypeDefault = {
  archetype: string;
  label: string;
  assumedCardinality: number;
  rationale: string;
};

export const IMPACT_ARCHETYPE_DEFAULTS: ImpactArchetypeDefault[] = [
  {
    archetype: "uuid_request_id",
    label: "UUID / request ID / trace ID",
    assumedCardinality: 1_000_000,
    rationale: "One value per request; roughly 12 requests/sec over a full-retention day reaches 1M.",
  },
  {
    archetype: "email",
    label: "Email",
    assumedCardinality: 100_000,
    rationale: "Tied to a mid-market registered-user base.",
  },
  {
    archetype: "user_id",
    label: "User / account / customer ID",
    assumedCardinality: 100_000,
    rationale: "Mid-market registered-user base for personal identity labels.",
  },
  {
    archetype: "tenant_id",
    label: "Tenant / org / workspace / project ID",
    assumedCardinality: 10_000,
    rationale: "B2B tenant counts are commonly thousands, not millions; separated from user IDs.",
  },
  {
    archetype: "session_id",
    label: "Session / device / client / IP",
    assumedCardinality: 250_000,
    rationale: "About 2-5 sessions or devices per user on a 100K-user baseline.",
  },
  {
    archetype: "url_path",
    label: "URL path / endpoint / route",
    assumedCardinality: 50_000,
    rationale: "Routes multiplied by dynamic path segments in a mid-market service.",
  },
  {
    archetype: "hostname",
    label: "Hostname / pod / container / region",
    assumedCardinality: 5_000,
    rationale: "Hundreds to thousands of pods or hosts, preserving the historical 5K-region case.",
  },
  {
    archetype: "dynamic_template",
    label: "Dynamic template",
    assumedCardinality: 10_000,
    rationale: "Interpolated strings are genuinely unbounded without a static proof.",
  },
  {
    archetype: "unknown_dynamic",
    label: "Unrecognized dynamic label",
    assumedCardinality: 5_000,
    rationale: "Conservative fallback when the label cannot be mapped to a known family.",
  },
  {
    archetype: "environment",
    label: "Environment / stage / tier",
    assumedCardinality: 20,
    rationale: "Operational environment names are bounded by convention.",
  },
  {
    archetype: "http_status",
    label: "HTTP status / response code",
    assumedCardinality: 50,
    rationale: "Finite response-code space.",
  },
  {
    archetype: "http_method",
    label: "HTTP method",
    assumedCardinality: 10,
    rationale: "Tiny finite verb set.",
  },
];

export const IMPACT_PRICING_ESTIMATES = [
  { platform: "prometheus", label: "Prometheus / Grafana Cloud", price: "$0.0065 / active series / month", model: "per_series" },
  { platform: "datadog", label: "Datadog indexed custom metrics", price: "$0.05 / indexed custom metric / month", model: "per_series" },
  { platform: "datadog_ingested", label: "Datadog ingested custom metrics", price: "$0.001 / ingested custom metric / month", model: "per_series" },
  { platform: "aws_cloudwatch", label: "AWS CloudWatch", price: "Tiered: $0.30 / $0.10 / $0.05 / $0.02", model: "tiered" },
  { platform: "gcp_monitoring", label: "GCP Cloud Monitoring", price: "Usage-dependent; no static per-series price", model: "usage_dependent" },
  { platform: "azure_monitor", label: "Azure Monitor custom metrics", price: "$0.10 / active time series / month", model: "per_series" },
  { platform: "new_relic", label: "New Relic / Dynatrace", price: "$0.10 / series / month", model: "per_series" },
  { platform: "influxdb", label: "InfluxDB / Telegraf", price: "$0.005 / series / month", model: "per_series" },
  { platform: "signalfx", label: "SignalFx", price: "$0.05 / series / month", model: "per_series" },
] as const;

export const IMPACT_EXAMPLE = {
  archetype: "user_id",
  label: "user_id",
  cardinality: 100_000,
  platform: "datadog",
  platformLabel: "Datadog indexed custom metrics",
  unitPriceUsd: 0.05,
  monthlyCostUsd: 5_000,
  methodologyHref: "/docs#roi-methodology",
};

type ImpactLike = {
  estimated_monthly_cost?: number;
  metric_cardinality?: number;
  assumed_cardinality?: number;
  impact_cardinality_archetype?: string;
  cardinality_archetype?: string;
  impact_assumption_source?: string;
  impact_platform?: string;
  impact_unit_price_usd?: number;
  impact_pricing_model?: string;
  observed_cardinality?: number;
  observed_provider?: string;
  observed_window?: string;
  label_name?: string;
  label_or_tag_name?: string;
};

export function formatUsd(value: number, maximumFractionDigits = 0): string {
  return `$${value.toLocaleString(undefined, { maximumFractionDigits })}`;
}

export function formatPlatform(platform?: string): string {
  if (!platform) return "monitoring backend";
  const known: Record<string, string> = {
    prometheus: "Prometheus",
    datadog: "Datadog",
    datadog_statsd: "Datadog StatsD",
    aws_cloudwatch: "AWS CloudWatch",
    gcp_monitoring: "GCP Cloud Monitoring",
    azure_monitor: "Azure Monitor",
    new_relic: "New Relic",
    dynatrace: "Dynatrace",
    signalfx: "SignalFx",
    influxdb: "InfluxDB",
    telegraf_influx: "Telegraf / InfluxDB",
  };
  return known[platform] ?? platform.replaceAll("_", " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export function unitPriceFromImpact(impact: ImpactLike): number {
  if (impact.impact_unit_price_usd && impact.impact_unit_price_usd > 0) {
    return impact.impact_unit_price_usd;
  }
  const cardinality = impact.assumed_cardinality || impact.metric_cardinality || 0;
  const monthly = impact.estimated_monthly_cost || 0;
  return cardinality > 0 && monthly > 0 ? monthly / cardinality : 0;
}

export function impactCardinality(impact: ImpactLike): number {
  if (impact.observed_cardinality && impact.observed_cardinality > 0) {
    return impact.observed_cardinality;
  }
  return impact.assumed_cardinality || impact.metric_cardinality || 0;
}

export function buildImpactFormula(impact: ImpactLike): {
  text: string;
  shortText: string;
  vendor: string;
  cardinality: number;
  unitPriceUsd: number;
  monthlyCostUsd: number;
  isObserved: boolean;
} {
  const cardinality = impactCardinality(impact);
  const monthly = impact.estimated_monthly_cost || 0;
  const unitPrice = unitPriceFromImpact(impact);
  const archetype = impact.impact_cardinality_archetype || impact.cardinality_archetype || "unknown_dynamic";
  const label = impact.label_name || impact.label_or_tag_name || "label";
  const vendor = formatPlatform(impact.impact_platform);
  const isObserved = impact.impact_assumption_source === "observed_live" || Boolean(impact.observed_cardinality);
  const source = isObserved ? "Observed at" : "Modeled at";
  const sourceDetail = isObserved
    ? [impact.observed_provider, impact.observed_window].filter(Boolean).join(", ")
    : `${archetype} archetype default`;
  const price = unitPrice > 0 ? `$${unitPrice.toFixed(4)}/series/mo` : "usage-dependent pricing";
  const monthlyText = monthly > 0 ? `${formatUsd(monthly)}/mo` : "unpriced estimate";
  const text = `${source} ${cardinality.toLocaleString()} distinct ${label} values (${sourceDetail}) x ${price} (${vendor}) = ${monthlyText}. ${
    isObserved
      ? "Observed live telemetry replaces the static archetype assumption."
      : "Estimate - connect live telemetry to replace this with observed cardinality."
  }`;
  return {
    text,
    shortText: `${cardinality.toLocaleString()} values x ${price} = ${monthlyText}`,
    vendor,
    cardinality,
    unitPriceUsd: unitPrice,
    monthlyCostUsd: monthly,
    isObserved,
  };
}
