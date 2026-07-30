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
  requestShape: string;
  notes?: ReactNode;
};

export const LIVE_API_VENDORS: LiveApiVendor[] = [
  {
    id: "datadog",
    label: "Datadog",
    envVars: [
      { name: "MG_DD_ENABLED" }, { name: "MG_DD_API_KEY" },
      { name: "MG_DD_APP_KEY" }, { name: "MG_DD_SITE" },
      { name: "MG_DD_EDP_RATE", note: "optional negotiated $/series rate" },
    ],
    outboundUrl: "https://api.{site}/api/v2/metrics/{metric}/all-tags",
    requestShape: "curl -sS -H \"DD-API-KEY: $MG_DD_API_KEY\" -H \"DD-APPLICATION-KEY: $MG_DD_APP_KEY\" \"https://api.$MG_DD_SITE/api/v2/metrics/$METRIC_NAME/all-tags?window%5Bseconds%5D=86400\"",
    notes: "MetricGuard counts distinct values from the all-tags response. The window is sent in seconds and is clamped to Datadog's four-hour minimum.",
  },
  {
    id: "prometheus",
    label: "Prometheus",
    envVars: [
      { name: "MG_PROM_ENABLED" }, { name: "MG_PROM_URL" },
      { name: "MG_PROM_TOKEN", note: "or MG_PROM_BASIC_AUTH" },
    ],
    outboundUrl: "{MG_PROM_URL}/api/v1/query",
    requestShape: "curl -sS -H \"Authorization: Bearer $MG_PROM_TOKEN\" --get \"$MG_PROM_URL/api/v1/query\" --data-urlencode 'query=count(count by (user_id) (last_over_time(http_requests_total{user_id!=\"\"}[7d])))'",
    notes: "Use either a bearer token or basic authentication when your Prometheus endpoint requires it.",
  },
  {
    id: "aws",
    label: "AWS CloudWatch",
    envVars: [
      { name: "MG_AWS_ENABLED" }, { name: "AWS_ACCESS_KEY_ID" },
      { name: "AWS_SECRET_ACCESS_KEY" },
      { name: "AWS_SESSION_TOKEN", note: "optional, temporary credentials" },
      { name: "MG_AWS_REGION", note: "or AWS_REGION; defaults to us-east-1" },
      { name: "MG_AWS_CREDENTIAL_PROVIDER", note: "optional: env | imds | ecs | eks | irsa | auto (default auto)" },
      { name: "MG_AWS_INCLUDE_LINKED_ACCOUNTS", note: "optional: =1 for cross-account observability" },
      { name: "MG_AWS_COST_EXPLORER_ENABLED", note: "chargeback, metered $0.01/query" },
    ],
    outboundUrl: "https://monitoring.{region}.amazonaws.com",
    requestShape: "aws cloudwatch list-metrics \\\n  --region \"$AWS_REGION\" \\\n  --metric-name http_requests_total \\\n  --recently-active PT3H \\\n  --max-items 1",
    notes: "The AWS CLI signs ListMetrics through its standard credential chain, so the secret key is not placed in command arguments. MetricGuard also uses signed ListMetrics requests, and a region is always required: MG_AWS_REGION wins, then AWS_REGION, then us-east-1. Static keys are only one option; the default credential chain (MG_AWS_CREDENTIAL_PROVIDER=auto) also accepts shared credential files, ECS task roles, EKS Pod Identity, IRSA, and the instance metadata service. On a host that carries an instance or task role, enabling MG_AWS_ENABLED=1 without static keys therefore queries CloudWatch under that role. Set MG_AWS_CREDENTIAL_PROVIDER=env to restrict resolution to the explicit AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY variables. Cost Explorer is separate and optional.",
  },
  {
    id: "gcp",
    label: "GCP Cloud Monitoring",
    envVars: [
      { name: "MG_GCP_ENABLED" }, { name: "GOOGLE_APPLICATION_CREDENTIALS" },
      { name: "MG_GCP_PROJECT_ID", note: "optional" },
      { name: "MG_GCP_CREDENTIAL_PROVIDER", note: "optional: file | adc | wif | metadata | auto" },
    ],
    outboundUrl: "https://monitoring.googleapis.com/v1/projects/{project}/location/global/prometheus/api/v1/label/{label}/values",
    requestShape: "curl -sS -H \"Authorization: Bearer $(gcloud auth application-default print-access-token)\" \"https://monitoring.googleapis.com/v1/projects/$MG_GCP_PROJECT_ID/location/global/prometheus/api/v1/label/user_id/values?match%5B%5D=http_requests_total&start=$START_UNIX&end=$END_UNIX\"",
    notes: "MetricGuard tries the Google Managed Service for Prometheus label-values endpoint first. If that path is unavailable, it falls back to Cloud Monitoring timeSeries.list with the LCFL window.",
  },
  {
    id: "azure",
    label: "Azure Monitor",
    envVars: [
      { name: "MG_AZ_ENABLED" }, { name: "AZURE_TENANT_ID" },
      { name: "AZURE_CLIENT_ID" }, { name: "AZURE_CLIENT_SECRET" },
      { name: "AZURE_SUBSCRIPTION_ID" }, { name: "MG_AZ_RESOURCE_URI" },
      { name: "MG_AZ_RATE" },
      { name: "AZURE_FEDERATED_TOKEN_FILE", note: "Workload Identity, replaces the client secret" },
      { name: "MG_AZ_CREDENTIAL_PROVIDER", note: "optional: client_secret | federated | imds | auto" },
      { name: "MG_AZ_METRIC_NAMESPACE", note: "optional, disambiguates multi-provider resources" },
    ],
    outboundUrl: "https://management.azure.com{resource}/…/metrics",
    requestShape: "curl -sS -H \"Authorization: Bearer $AZ_TOKEN\" \"https://management.azure.com$MG_AZ_RESOURCE_URI/providers/microsoft.insights/metrics?api-version=2023-10-01&metricnames=http_requests_total&resultType=Metadata&top=10000&timespan=$START_ISO/$END_ISO\"",
    notes: "MetricGuard requests metric metadata for the selected resource and applies the configured LCFL window to the timespan. On AKS, Workload Identity is the recommended setup: set AZURE_CLIENT_ID and AZURE_TENANT_ID and let the projected AZURE_FEDERATED_TOKEN_FILE stand in for the client secret. Set MG_AZ_METRIC_NAMESPACE when a resource exposes metrics from more than one provider.",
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
    outboundUrl: "{MG_MIMIR_URL}/api/v1/cardinality/active_series",
    requestShape: "curl -sS -H \"X-Scope-OrgID: $MG_MIMIR_TENANT_ID\" -H \"Authorization: Bearer $MG_MIMIR_TOKEN\" --get \"$MG_MIMIR_URL/api/v1/cardinality/active_series\" --data-urlencode 'selector=http_requests_total{user_id!=\"\"}'",
    notes: "MetricGuard uses Mimir's active-series cardinality API for LCFL. A deployment that does not expose that API can fall back to the Prometheus-compatible label-values endpoint.",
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
    requestShape: "curl -sS -H \"X-Scope-OrgID: $MG_TEMPO_TENANT_ID\" -H \"Authorization: Bearer $MG_TEMPO_TOKEN\" --get \"$MG_TEMPO_URL/api/metrics/query_range\" --data-urlencode 'q={ span.http_requests_total != nil } | count_over_time() by(span.user_id)' --data-urlencode 'since=7d'",
    notes: "Tempo also requires metrics-generator with local-blocks enabled and a backend query window that covers the LCFL lookback. An empty generator ring or a successful response with no series leaves the static finding classification unchanged.",
  },
  {
    id: "signoz",
    label: "SigNoz",
    envVars: [
      { name: "MG_SIGNOZ_ENABLED" }, { name: "MG_SIGNOZ_URL" },
      { name: "MG_SIGNOZ_API_KEY", note: "SIGNOZ-API-KEY header, not Authorization: Bearer" },
    ],
    outboundUrl: "{MG_SIGNOZ_URL}/api/v5/query_range",
    requestShape: "curl -sS -X POST -H \"SIGNOZ-API-KEY: $MG_SIGNOZ_API_KEY\" -H 'Content-Type: application/json' \"$MG_SIGNOZ_URL/api/v5/query_range\" -d '{\"schemaVersion\":\"v1\",\"start\":0,\"end\":0,\"requestType\":\"scalar\",\"compositeQuery\":{\"queries\":[{\"type\":\"promql\",\"spec\":{\"name\":\"A\",\"query\":\"count(count by (user_id) (last_over_time(http_requests_total{user_id!=\\\"\\\"}[7d])))\",\"step\":60,\"disabled\":false}}]}}'",
    notes: "SigNoz uses the v5 query API, a PromQL scalar request, and the SIGNOZ-API-KEY header. MetricGuard does not send the key as a bearer token.",
  },
  {
    id: "otel",
    label: "OpenTelemetry (router)",
    envVars: [
      { name: "MG_OTEL_BACKEND", note: "mimir | tempo | signoz | prometheus" },
    ],
    outboundUrl: "No separate query URL. Requests use the selected backend.",
    requestShape: "# Local setup example\nMG_OTEL_BACKEND=mimir \\\n  MG_MIMIR_ENABLED=1 \\\n  MG_MIMIR_URL=https://mimir.example.com \\\n  MG_MIMIR_TENANT_ID=tenant-a \\\n  metricguard scan .",
    notes: "OpenTelemetry is a router, not a separate query service. Select Prometheus, Mimir, Tempo, or SigNoz in the dashboard, or set MG_OTEL_BACKEND locally with that provider's complete enabled configuration. The selector alone cannot start a request.",
  },
];
