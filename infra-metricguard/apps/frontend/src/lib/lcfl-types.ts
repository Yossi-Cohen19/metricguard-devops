// Client-safe LCFL types + constants (Sprint 2.1; Codex Gate A BLOCK#3 fix).
//
// These are pure type aliases + literal-valued constants with no side-
// effects and no server imports, so client components can import from
// here without pulling in @clerk/nextjs/server or next/cache (which
// live in @/lib/api alongside the server-side fetch helpers).
//
// The same identifiers are re-exported from @/lib/api so server-side
// code (server components, server actions, /api/proxy/* routes) keeps a
// single import path. Do NOT add server imports to this module.

// ── Wave-2 LCFL classifier hint stamped onto each finding ──────────────
// Matches the 5-value enum in metricguard/models/finding.py LcflStatus
// and the CHECK constraint on findings.lcfl_status (migration 023).

export type LcflStatus =
  | "NOT_QUERIED"
  | "OBSERVED_BOUNDED"
  | "OBSERVED_UNBOUNDED"
  | "PROVIDER_UNAVAILABLE"
  | "TIER_DISABLED";

// Human-readable label + Tailwind tone hint for each LCFL bucket. The
// findings table + dashboard chips read this so a single rename of a
// status only touches one file.
export const LCFL_STATUS_META: Record<
  LcflStatus,
  { label: string; tone: "neutral" | "success" | "danger" | "warning" }
> = {
  NOT_QUERIED: { label: "not queried", tone: "neutral" },
  OBSERVED_BOUNDED: { label: "observed bounded", tone: "success" },
  OBSERVED_UNBOUNDED: { label: "observed unbounded", tone: "danger" },
  PROVIDER_UNAVAILABLE: { label: "provider unavailable", tone: "warning" },
  TIER_DISABLED: { label: "tier disabled", tone: "neutral" },
};

// ── Wave-3 LCFL provider configuration (Sprint 2.2 backend, 2.1 UI) ───

// Provider keys persisted in integration_configs since migrations 024/030.
// Mirrors the Go lcflProviders map in
// infra-metricguard/apps/api/internal/handler/integrations.go.
export type LcflProvider =
  | "prometheus"
  | "datadog"
  | "cloudwatch"
  | "gcp"
  | "azure"
  | "mimir"
  | "tempo"
  | "signoz"
  | "otel";

export const LCFL_PROVIDERS: LcflProvider[] = [
  "prometheus",
  "datadog",
  "cloudwatch",
  "gcp",
  "azure",
  "mimir",
  "tempo",
  "signoz",
  "otel",
];

// Shape returned by GET /api/v1/integrations. Each LCFL provider row
// echoes non-sensitive fields verbatim and masks credentials. The
// shape mirrors the Go IntegrationConfigResponse struct.
export interface LcflProviderConfig {
  provider: LcflProvider;
  enabled: boolean;
  // Prometheus
  prometheus_url?: string;
  prometheus_token_mask?: string;
  prometheus_basic_auth_user?: string;
  // Datadog
  datadog_api_key_mask?: string;
  datadog_app_key_mask?: string;
  datadog_site?: string;
  // CloudWatch (aws)
  aws_access_key_id?: string;
  aws_secret_access_key_mask?: string;
  aws_region?: string;
  // GCP
  gcp_service_account_mask?: string;
  gcp_project_id?: string;
  // Azure
  azure_tenant_id?: string;
  azure_client_id?: string;
  azure_client_secret_mask?: string;
  azure_subscription_id?: string;
  azure_resource_uri?: string;
  azure_rate_per_series?: string;
  // Grafana Mimir
  mimir_url?: string;
  mimir_tenant_id_mask?: string;
  mimir_token_mask?: string;
  // Grafana Tempo
  tempo_url?: string;
  tempo_tenant_id_mask?: string;
  tempo_token_mask?: string;
  tempo_basic_auth_mask?: string;
  tempo_span_attr_guard?: boolean;
  // SigNoz
  signoz_url?: string;
  signoz_api_key_mask?: string;
  // OpenTelemetry backend router
  otel_backend?: "prometheus" | "mimir" | "tempo" | "signoz";
}

// PUT body — only sends fields the UI actually changes. Empty string
// clears; omitted leaves existing untouched. Mirrors the Go request
// struct in IntegrationsHandler.Toggle.
export interface LcflProviderUpdate {
  enabled: boolean;
  prometheus_url?: string;
  prometheus_token?: string;
  prometheus_basic_auth_user?: string;
  prometheus_basic_auth_pass?: string;
  datadog_api_key?: string;
  datadog_app_key?: string;
  datadog_site?: string;
  aws_access_key_id?: string;
  aws_secret_access_key?: string;
  aws_session_token?: string;
  aws_region?: string;
  gcp_service_account_json?: string;
  gcp_project_id?: string;
  azure_tenant_id?: string;
  azure_client_id?: string;
  azure_client_secret?: string;
  azure_subscription_id?: string;
  azure_resource_uri?: string;
  azure_rate_per_series?: string;
  mimir_url?: string;
  mimir_tenant_id?: string;
  mimir_token?: string;
  tempo_url?: string;
  tempo_tenant_id?: string;
  tempo_token?: string;
  tempo_basic_auth?: string;
  tempo_span_attr_guard?: boolean;
  signoz_url?: string;
  signoz_api_key?: string;
  otel_backend?: "prometheus" | "mimir" | "tempo" | "signoz";
}
