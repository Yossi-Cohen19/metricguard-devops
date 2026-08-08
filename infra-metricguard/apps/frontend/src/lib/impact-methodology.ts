/**
 * Date the per-platform list prices below were last checked against vendor
 * pricing pages. It is rendered publicly as "Prices last checked …", so
 * re-checking the prices and bumping this date is a release-checklist item.
 */
export const IMPACT_METHOD_VERIFIED_DATE = "2026-07-06";

export type ImpactArchetypeDefault = {
  archetype: string;
  label: string;
  assumedCardinality: number;
  rationale: string;
};

export type EstimateSource = "default" | "customized" | "observed" | "withheld";

export type OrgScaleProfile = {
  registered_users?: number;
  tenants?: number;
  daily_requests?: number;
  fleet_size?: number;
  distinct_routes?: number;
  archetype_overrides?: Record<string, number>;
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
  {
    archetype: "moderate_bounded",
    label: "Moderately bounded value",
    assumedCardinality: 65_535,
    rationale:
      "Applied as a floor when the scan proves the value is bounded but only within a wide domain, such as a port or a numeric identifier space.",
  },
  {
    archetype: "bounded_enum",
    label: "Proven bounded enum",
    assumedCardinality: 100,
    rationale:
      "Applied as a cap when the scan proves a closed value set, such as an enum, a constant set, or a schema-typed field.",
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
  { platform: "honeycomb", label: "Honeycomb", price: "Billed per event, so label cardinality alone yields no dollar estimate", model: "per_event" },
  { platform: "aws_xray", label: "AWS X-Ray", price: "Billed per trace, so label cardinality alone yields no dollar estimate", model: "per_event" },
  { platform: "appdynamics", label: "AppDynamics", price: "Licensed per host, so label cardinality alone yields no dollar estimate", model: "license" },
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
  cost_withheld?: boolean | null;
  // Explicit null = the scanner WITHHELD the series estimate (the API emits
  // JSON null, never omitting the key). undefined = a legacy payload that
  // simply never carried the field — the default-estimate path still applies.
  metric_cardinality?: number | null;
  assumed_cardinality?: number | null;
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
  display_estimate_source?: EstimateSource;
  display_cardinality?: number | null;
  display_cardinality_source?: string;
  display_source_label?: string;
  display_cost_basis?: string;
};

export type ResolvedImpact = {
  monthlyCostUsd: number;
  // null = the scanner withheld the series estimate; render a dash, never a
  // fabricated archetype default.
  cardinality: number | null;
  unitPriceUsd: number;
  source: EstimateSource;
  sourceLabel: string;
  cardinalitySource: string;
  costBasis: string;
  archetype: string;
};

/**
 * True when the scanner deliberately withheld the series/cardinality
 * estimate: both wire fields are explicit nulls and no live-telemetry
 * observation supplies a real number. Legacy payloads where the fields are
 * merely absent (undefined) are NOT withheld — they keep the historical
 * default-estimate behaviour.
 */
export function seriesWithheld(impact: ImpactLike): boolean {
  return (
    impact.metric_cardinality === null &&
    impact.assumed_cardinality == null &&
    !(typeof impact.observed_cardinality === "number" && impact.observed_cardinality > 0)
  );
}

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

export function impactCardinality(impact: ImpactLike): number | null {
  if (seriesWithheld(impact)) {
    return null;
  }
  if (impact.display_cardinality && impact.display_cardinality > 0) {
    return impact.display_cardinality;
  }
  if (impact.observed_cardinality && impact.observed_cardinality > 0) {
    return impact.observed_cardinality;
  }
  return impact.assumed_cardinality || impact.metric_cardinality || 0;
}

function defaultForArchetype(archetype: string): ImpactArchetypeDefault | undefined {
  return IMPACT_ARCHETYPE_DEFAULTS.find((row) => row.archetype === archetype);
}

function positiveNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : undefined;
}

function derivedCardinality(archetype: string, profile: OrgScaleProfile): {
  value: number;
  source: string;
} | null {
  const users = positiveNumber(profile.registered_users);
  if ((archetype === "user_id" || archetype === "email") && users) {
    return { value: Math.round(users), source: "registered_users" };
  }
  if (archetype === "session_id" && users) {
    return { value: Math.round(users * 2.5), source: "registered_users x 2.5" };
  }
  const tenants = positiveNumber(profile.tenants);
  if (archetype === "tenant_id" && tenants) {
    return { value: Math.round(tenants), source: "tenants" };
  }
  const requests = positiveNumber(profile.daily_requests);
  if (archetype === "uuid_request_id" && requests) {
    return { value: Math.round(requests), source: "daily_requests" };
  }
  const fleet = positiveNumber(profile.fleet_size);
  if (archetype === "hostname" && fleet) {
    return { value: Math.round(fleet), source: "fleet_size" };
  }
  const routes = positiveNumber(profile.distinct_routes);
  if (archetype === "url_path" && routes) {
    return { value: Math.round(routes), source: "distinct_routes" };
  }
  return null;
}

export function effectiveArchetypeCardinality(
  archetype: string,
  profile: OrgScaleProfile = {},
): { value: number; source: "default" | "derived" | "override"; label: string } {
  const override = positiveNumber(profile.archetype_overrides?.[archetype]);
  if (override) {
    return { value: Math.round(override), source: "override", label: "overridden" };
  }
  const derived = derivedCardinality(archetype, profile);
  if (derived) {
    return {
      value: derived.value,
      source: "derived",
      label: `derived from ${derived.source}`,
    };
  }
  return {
    value: defaultForArchetype(archetype)?.assumedCardinality ?? 0,
    source: "default",
    label: "default",
  };
}

export function resolveFindingImpact(
  impact: ImpactLike,
  profile: OrgScaleProfile = {},
): ResolvedImpact {
  const archetype =
    impact.impact_cardinality_archetype ||
    impact.cardinality_archetype ||
    "unknown_dynamic";
  const unitPrice = unitPriceFromImpact(impact);

  // The scanner deliberately withheld the series estimate: never rebuild it
  // from archetype/profile defaults ("never fabricated when absent" — the
  // stated design principle of the detail page's evidence chips). Only a
  // real live-telemetry observation (handled below) may supply a number.
  if (seriesWithheld(impact)) {
    return {
      monthlyCostUsd: impact.estimated_monthly_cost || 0,
      cardinality: null,
      unitPriceUsd: unitPrice,
      source: "withheld",
      sourceLabel: "Withheld",
      cardinalitySource: "withheld by scanner",
      costBasis:
        "The scanner withheld this estimate; absence of an estimate is not an absence of risk.",
      archetype,
    };
  }

  if (impact.observed_cardinality && impact.observed_cardinality > 0) {
    const cardinality = Math.round(impact.observed_cardinality);
    const monthly = unitPrice > 0 ? cardinality * unitPrice : impact.estimated_monthly_cost || 0;
    const provider = impact.observed_provider ? ` via ${impact.observed_provider}` : "";
    const window = impact.observed_window ? ` over ${impact.observed_window}` : "";
    return {
      monthlyCostUsd: monthly,
      cardinality,
      unitPriceUsd: unitPrice,
      source: "observed",
      sourceLabel: "Observed",
      cardinalitySource: `live telemetry${provider}${window}`,
      costBasis: "Live telemetry overrides profile and defaults.",
      archetype,
    };
  }

  const override = positiveNumber(profile.archetype_overrides?.[archetype]);
  if (override) {
    const cardinality = Math.round(override);
    return {
      monthlyCostUsd: unitPrice > 0 ? cardinality * unitPrice : impact.estimated_monthly_cost || 0,
      cardinality,
      unitPriceUsd: unitPrice,
      source: "customized",
      sourceLabel: "Customized",
      cardinalitySource: `${archetype} override`,
      costBasis: "Per-archetype override from the organisation scale profile.",
      archetype,
    };
  }

  const derived = derivedCardinality(archetype, profile);
  if (derived) {
    return {
      monthlyCostUsd: unitPrice > 0 ? derived.value * unitPrice : impact.estimated_monthly_cost || 0,
      cardinality: derived.value,
      unitPriceUsd: unitPrice,
      source: "customized",
      sourceLabel: "Customized",
      cardinalitySource: derived.source,
      costBasis: "Derived from the organisation scale profile.",
      archetype,
    };
  }

  const fallbackDefault =
    impact.assumed_cardinality ||
    defaultForArchetype(archetype)?.assumedCardinality ||
    impact.metric_cardinality ||
    0;
  const monthly = unitPrice > 0
    ? fallbackDefault * unitPrice
    : impact.estimated_monthly_cost || 0;
  return {
    monthlyCostUsd: monthly,
    cardinality: fallbackDefault,
    unitPriceUsd: unitPrice,
    source: "default",
    sourceLabel: "Default estimate",
    cardinalitySource: `${archetype} archetype default`,
    costBasis: "MetricGuard mid-market default from the scan payload.",
    archetype,
  };
}

export function withResolvedImpact<T extends ImpactLike>(
  finding: T,
  profile: OrgScaleProfile = {},
): T {
  const resolved = resolveFindingImpact(finding, profile);
  return {
    ...finding,
    estimated_monthly_cost:
      finding.cost_withheld === false
        ? resolved.monthlyCostUsd
        : finding.estimated_monthly_cost,
    metric_cardinality: finding.metric_cardinality,
    assumed_cardinality:
      resolved.source === "observed" ? finding.assumed_cardinality : resolved.cardinality,
    display_estimate_source: resolved.source,
    display_cardinality: resolved.cardinality,
    display_cardinality_source: resolved.cardinalitySource,
    display_source_label: resolved.sourceLabel,
    display_cost_basis: resolved.costBasis,
  };
}

export function estimateSourceLabel(source: EstimateSource | undefined): string {
  if (source === "observed") return "Observed";
  if (source === "customized") return "Customized";
  if (source === "withheld") return "Withheld";
  return "Default estimate";
}

export function estimateSourceTone(source: EstimateSource | undefined): string {
  if (source === "observed") return "border-success/30 bg-success/10 text-success";
  if (source === "customized") return "border-primary/30 bg-primary/10 text-primary";
  return "border-border bg-muted/35 text-muted-foreground";
}

export function buildImpactFormula(impact: ImpactLike): {
  text: string;
  shortText: string;
  vendor: string;
  cardinality: number | null;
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
  if (cardinality === null) {
    // Withheld: no formula can be stated without fabricating its inputs.
    const text = `Series estimate withheld by the scanner for this ${label} finding; no cardinality or cost formula is stated. Absence of an estimate is not an absence of risk.`;
    return {
      text,
      shortText: "Series estimate withheld",
      vendor,
      cardinality: null,
      unitPriceUsd: unitPrice,
      monthlyCostUsd: monthly,
      isObserved: false,
    };
  }
  if (impact.cost_withheld !== false) {
    const withheld = impact.cost_withheld === true;
    return {
      text: withheld
        ? `Cost estimate withheld by the scanner for this ${label} finding. Absence of an estimate is not an absence of risk.`
        : `Cost estimate unavailable for this ${label} finding. Absence of an estimate is not an absence of risk.`,
      shortText: withheld ? "Cost estimate withheld" : "Cost estimate unavailable",
      vendor,
      cardinality,
      unitPriceUsd: unitPrice,
      monthlyCostUsd: monthly,
      isObserved: false,
    };
  }
  const isObserved =
    impact.display_estimate_source === "observed" ||
    impact.impact_assumption_source === "observed_live" ||
    Boolean(impact.observed_cardinality);
  const isCustomized = impact.display_estimate_source === "customized";
  const source = isObserved ? "Observed at" : isCustomized ? "Customized at" : "Modeled at";
  const sourceDetail =
    impact.display_cardinality_source ||
    (isObserved
      ? [impact.observed_provider, impact.observed_window].filter(Boolean).join(", ")
      : `${archetype} archetype default`);
  const price = unitPrice > 0 ? `$${unitPrice.toFixed(4)}/series/mo` : "usage-dependent pricing";
  const monthlyText = monthly > 0 ? `${formatUsd(monthly)}/mo` : "unpriced estimate";
  const text = `${source} ${cardinality.toLocaleString()} distinct ${label} values (${sourceDetail}) x ${price} (${vendor}) = ${monthlyText}. ${
    isObserved
      ? "Observed live telemetry replaces the static archetype assumption."
      : isCustomized
        ? "Customized org scale profile replaces the scanner's mid-market default."
        : "Default estimate - customize your org scale profile or connect live telemetry to replace it."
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
