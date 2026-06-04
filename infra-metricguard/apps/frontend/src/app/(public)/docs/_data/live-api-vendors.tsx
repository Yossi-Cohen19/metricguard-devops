import type { ReactNode } from "react";

export type EnvVar = { name: string; note?: string };

export type LiveApiVendor = {
  id:
    | "datadog"
    | "prometheus"
    | "aws"
    | "gcp"
    | "azure"
    | "mimir"
    | "tempo"
    | "signoz"
    | "otel";
  label: string;
  envVars: EnvVar[];
  outboundUrl: string;
  curl: string;
  notes?: ReactNode;
};

export const LIVE_API_VENDORS: LiveApiVendor[] = [
  {
    id: "datadog",
    label: "Datadog",
    envVars: [
      { name: "MG_DD_ENABLED" }, { name: "MG_DD_API_KEY" },
      { name: "MG_DD_APP_KEY" }, { name: "MG_DD_SITE" },
    ],
    outboundUrl: "https://api.{site}/api/v2/metrics/…",
    curl: "curl -sH \"DD-API-KEY: $MG_DD_API_KEY\" -H \"DD-APPLICATION-KEY: $MG_DD_APP_KEY\" \"https://api.$MG_DD_SITE/api/v2/metrics/active?from=$(date -v-1d +%s)\"",
  },
  {
    id: "prometheus",
    label: "Prometheus",
    envVars: [
      { name: "MG_PROM_ENABLED" }, { name: "MG_PROM_URL" },
      { name: "MG_PROM_TOKEN", note: "or MG_PROM_BASIC_AUTH" },
    ],
    outboundUrl: "{MG_PROM_URL}/api/v1/query",
    curl: "curl -sH \"Authorization: Bearer $MG_PROM_TOKEN\" \"$MG_PROM_URL/api/v1/query?query=up\"",
  },
  {
    id: "aws",
    label: "AWS CloudWatch",
    envVars: [
      { name: "MG_AWS_ENABLED" }, { name: "AWS_ACCESS_KEY_ID" },
      { name: "AWS_SECRET_ACCESS_KEY" },
      { name: "MG_AWS_COST_EXPLORER_ENABLED", note: "chargeback, metered $0.01/query" },
    ],
    outboundUrl: "https://monitoring.{region}.amazonaws.com",
    curl: "curl -s \"https://monitoring.$AWS_REGION.amazonaws.com/?Action=ListMetrics&MaxRecords=1\" --aws-sigv4 \"aws:amz:$AWS_REGION:cloudwatch\" --user \"$AWS_ACCESS_KEY_ID:$AWS_SECRET_ACCESS_KEY\"",
  },
  {
    id: "gcp",
    label: "GCP Cloud Monitoring",
    envVars: [
      { name: "MG_GCP_ENABLED" }, { name: "GOOGLE_APPLICATION_CREDENTIALS" },
      { name: "MG_GCP_PROJECT_ID", note: "optional" },
    ],
    outboundUrl: "https://monitoring.googleapis.com/v3/projects/…",
    curl: "curl -sH \"Authorization: Bearer $(gcloud auth application-default print-access-token)\" \"https://monitoring.googleapis.com/v3/projects/$MG_GCP_PROJECT_ID/metricDescriptors?pageSize=1\"",
  },
  {
    id: "azure",
    label: "Azure Monitor",
    envVars: [
      { name: "MG_AZ_ENABLED" }, { name: "AZURE_TENANT_ID" },
      { name: "AZURE_CLIENT_ID" }, { name: "AZURE_CLIENT_SECRET" },
      { name: "AZURE_SUBSCRIPTION_ID" }, { name: "MG_AZ_RESOURCE_URI" },
      { name: "MG_AZ_RATE" },
    ],
    outboundUrl: "https://management.azure.com{resource}/…/metrics",
    curl: "curl -sH \"Authorization: Bearer $AZ_TOKEN\" \"https://management.azure.com$MG_AZ_RESOURCE_URI/providers/microsoft.insights/metrics?api-version=2023-10-01\"",
  },
  // ── Wave-2.5 OTel-routed backends ──────────────────────────────────
  {
    id: "mimir",
    label: "Grafana Mimir",
    envVars: [
      { name: "MG_MIMIR_ENABLED" }, { name: "MG_MIMIR_URL" },
      { name: "MG_MIMIR_TENANT_ID", note: "X-Scope-OrgID; recommended for multi-tenant" },
      { name: "MG_MIMIR_TOKEN", note: "optional Bearer" },
    ],
    outboundUrl: "{MG_MIMIR_URL}/api/v1/cardinality/label_values",
    curl: "curl -sH \"X-Scope-OrgID: $MG_MIMIR_TENANT_ID\" -H \"Authorization: Bearer $MG_MIMIR_TOKEN\" \"$MG_MIMIR_URL/api/v1/cardinality/label_values?label_names%5B%5D=user_id&selector=up\"",
  },
  {
    id: "tempo",
    label: "Grafana Tempo",
    envVars: [
      { name: "MG_TEMPO_ENABLED" }, { name: "MG_TEMPO_URL" },
      { name: "MG_TEMPO_TENANT_ID", note: "optional X-Scope-OrgID" },
      { name: "MG_TEMPO_TOKEN", note: "Bearer XOR MG_TEMPO_BASIC_AUTH" },
      { name: "MG_TEMPO_SPAN_ATTR_GUARD", note: "opt-in: =1 to enable span-attr cardinality" },
    ],
    outboundUrl: "{MG_TEMPO_URL}/api/metrics/query_range",
    curl: "curl -sH \"X-Scope-OrgID: $MG_TEMPO_TENANT_ID\" -H \"Authorization: Bearer $MG_TEMPO_TOKEN\" \"$MG_TEMPO_URL/api/metrics/query_range?q=%7B%7D%20%7C%20count_over_time()%20by(service.name)&since=1h\"",
  },
  {
    id: "signoz",
    label: "SigNoz",
    envVars: [
      { name: "MG_SIGNOZ_ENABLED" }, { name: "MG_SIGNOZ_URL" },
      { name: "MG_SIGNOZ_API_KEY", note: "SIGNOZ-API-KEY header — NOT Authorization: Bearer" },
    ],
    outboundUrl: "{MG_SIGNOZ_URL}/api/v5/query_range",
    curl: "curl -sX POST -H \"SIGNOZ-API-KEY: $MG_SIGNOZ_API_KEY\" -H 'Content-Type: application/json' \"$MG_SIGNOZ_URL/api/v5/query_range\" -d '{\"start\":0,\"end\":0,\"requestType\":\"scalar\",\"compositeQuery\":{\"queries\":[{\"type\":\"builder_query\",\"spec\":{\"name\":\"A\",\"signal\":\"metrics\",\"aggregations\":[{\"expression\":\"count_distinct(user_id)\"}],\"filter\":{\"expression\":\"__name__=\\\"http_requests_total\\\"\"}}}]}}'",
  },
  {
    id: "otel",
    label: "OpenTelemetry (router)",
    envVars: [
      { name: "MG_OTEL_BACKEND", note: "mimir | tempo | signoz | prometheus" },
    ],
    outboundUrl: "(routed) — see backend row above",
    // Codex round-2 D3: the OTel router is a routing meta-config, not an
    // independently enabled provider. There is no `MG_OTEL_ENABLED`
    // env var in the scanner; the router fires whenever the per-backend
    // gate (e.g. `MG_MIMIR_ENABLED=1`) is set AND `MG_OTEL_BACKEND` is
    // set to a built backend. Documenting a non-existent flag was a
    // genuine spec drift the previous round-1 pass introduced.
    curl: "# OTLP is push-only — there is no query endpoint to curl.\n# Set MG_OTEL_BACKEND=<backend> and configure the backend row above:\nMG_OTEL_BACKEND=mimir \\\n  MG_MIMIR_ENABLED=1 MG_MIMIR_URL=https://mimir.example.com \\\n  MG_MIMIR_TENANT_ID=tenant-a metricguard scan .",
    notes: "OTLP is push-only — there is no rpc Query in the spec. \"OTel live provider\" is implemented as a backend router: for findings whose platform=otel/opentelemetry, MG_OTEL_BACKEND picks which downstream store (Mimir / Tempo / SigNoz / Prometheus) answers the LCFL cardinality query. Defense-in-depth: setting MG_OTEL_BACKEND alone never triggers outbound HTTPS; the per-backend gate MG_<X>_ENABLED=1 is the real switch. Default (unset MG_OTEL_BACKEND) routes through the Prometheus backend (matches the dominant 2026 OTel→remote_write→Prom topology).",
  },
];
