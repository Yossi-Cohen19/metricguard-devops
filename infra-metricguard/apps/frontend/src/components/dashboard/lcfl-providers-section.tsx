"use client";

// Sprint 2.1 — Wave-3 Frontend LCFL Providers section.
//
// Renders one card per LCFL provider (prometheus / datadog / cloudwatch
// / gcp / azure) under Settings. Each card shows the current enabled
// state, a masked summary of stored credentials, and a "Configure" form
// that PUTs to /api/proxy/integrations/{provider} (server-side proxy
// route mirrors the existing IntegrationsSection pattern; raw
// X-License-Key never leaves the server boundary).
//
// Sensitive fields (tokens, secrets, service-account JSON) are
// write-only: the GET response masks them so the cleartext never
// reaches the client. Sending an empty string clears a field; sending
// undefined leaves it untouched (mirrors the Go IntegrationsHandler
// merge semantics).
//
// Plan ref: remaining_sprints.txt §Sprint 2.1.
// Codex Gate A BLOCK#3 fix: type-only imports + proxy fetch (no
// licenseKey prop) so the Clerk server module is not pulled into the
// client bundle and the raw license key stays server-side.

import { useEffect, useState } from "react";
import { Loader2, Save } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { toast } from "sonner";
// Import from the client-safe @/lib/lcfl-types module (Codex BLOCK#3 fix).
// Importing the runtime const LCFL_PROVIDERS from @/lib/api would drag
// in @clerk/nextjs/server and next/cache via api.ts's top-level imports,
// which fails `npm run build` for client components.
import type {
  LcflProvider,
  LcflProviderConfig,
  LcflProviderUpdate,
} from "@/lib/lcfl-types";
import { LCFL_PROVIDERS } from "@/lib/lcfl-types";

interface Props {
  isAdmin: boolean;
}

const PROVIDER_LABELS: Record<LcflProvider, string> = {
  prometheus: "Prometheus",
  datadog: "Datadog",
  cloudwatch: "AWS CloudWatch",
  gcp: "GCP Cloud Monitoring",
  azure: "Azure Monitor",
  mimir: "Grafana Mimir",
  tempo: "Grafana Tempo",
  signoz: "SigNoz",
  otel: "OpenTelemetry router",
};

const PROVIDER_BLURBS: Record<LcflProvider, string> = {
  prometheus: "Queries your Prometheus server's PromQL API for live label cardinality using the requested LCFL window.",
  datadog: "Queries Datadog /api/v2/metrics/{name}/all-tags and counts distinct values for the selected label and LCFL window.",
  cloudwatch: "Queries CloudWatch ListMetrics with SigV4-signed requests. ListMetrics reflects the provider's recent retention window.",
  gcp: "Queries Google Managed Service for Prometheus label values, with Cloud Monitoring timeSeries.list as a compatibility fallback.",
  azure: "Queries Azure Monitor microsoft.insights/metrics using a matching timespan.",
  mimir: "Queries Grafana Mimir cardinality APIs, with Prometheus-compatible fallback when cardinality analysis is disabled.",
  tempo: "Queries Grafana Tempo TraceQL Metrics for span-attribute cardinality only when both MetricGuard controls are enabled.",
  signoz: "Queries the SigNoz v5 range API with a PromQL scalar request and the SIGNOZ-API-KEY header.",
  otel: "Routes OpenTelemetry findings to Prometheus, Mimir, Tempo, or SigNoz. Select the route here for dashboard-managed setup.",
};

const PRIMARY_LCFL_PROVIDERS: LcflProvider[] = [
  "prometheus",
  "otel",
  "datadog",
  "cloudwatch",
  "gcp",
  "azure",
];

const OTEL_BACKEND_PROVIDERS: LcflProvider[] = ["mimir", "tempo", "signoz"];

// Per-provider field definitions — drives the configure form rendering.
type FieldKind = "url" | "text" | "password" | "textarea" | "switch" | "select";
interface FieldDef {
  key: keyof LcflProviderUpdate;
  label: string;
  kind: FieldKind;
  placeholder?: string;
  help?: string;
  defaultValue?: string;
  options?: Array<{ value: string; label: string }>;
  // Where to find the masked/echoed value on the config response.
  echoFrom?: keyof LcflProviderConfig;
}

const PROVIDER_FIELDS: Record<LcflProvider, FieldDef[]> = {
  otel: [
    {
      key: "otel_backend",
      label: "OTel backend",
      kind: "select",
      echoFrom: "otel_backend",
      defaultValue: "prometheus",
      options: [
        { value: "prometheus", label: "Prometheus" },
        { value: "mimir", label: "Grafana Mimir" },
        { value: "tempo", label: "Grafana Tempo" },
        { value: "signoz", label: "SigNoz" },
      ],
      help: "Dashboard-managed scans receive the selected route only with that backend's enabled configuration. For local setup, use MG_OTEL_BACKEND with the provider's complete enabled tuple.",
    },
    { key: "prometheus_url", label: "Prometheus URL", kind: "url", echoFrom: "prometheus_url", placeholder: "https://prometheus.example.com" },
    { key: "prometheus_token", label: "Prometheus bearer token (optional)", kind: "password", echoFrom: "prometheus_token_mask" },
    { key: "prometheus_basic_auth_user", label: "Prometheus basic auth user (optional)", kind: "text", echoFrom: "prometheus_basic_auth_user" },
    { key: "prometheus_basic_auth_pass", label: "Prometheus basic auth password (optional)", kind: "password" },
    { key: "mimir_url", label: "Grafana Mimir URL", kind: "url", echoFrom: "mimir_url", placeholder: "https://mimir.example.com" },
    { key: "mimir_tenant_id", label: "Mimir tenant ID / X-Scope-OrgID (optional)", kind: "password", echoFrom: "mimir_tenant_id_mask" },
    { key: "mimir_token", label: "Mimir bearer token (optional)", kind: "password", echoFrom: "mimir_token_mask" },
    { key: "tempo_url", label: "Grafana Tempo URL", kind: "url", echoFrom: "tempo_url", placeholder: "https://tempo.example.com" },
    { key: "tempo_tenant_id", label: "Tempo tenant ID / X-Scope-OrgID (optional)", kind: "password", echoFrom: "tempo_tenant_id_mask" },
    { key: "tempo_token", label: "Tempo bearer token (optional)", kind: "password", echoFrom: "tempo_token_mask" },
    { key: "tempo_basic_auth", label: "Tempo basic auth user:password (optional)", kind: "password", echoFrom: "tempo_basic_auth_mask" },
    {
      key: "tempo_span_attr_guard",
      label: "Enable Tempo span-attribute cardinality queries",
      kind: "switch",
      echoFrom: "tempo_span_attr_guard",
      help: "Enable only after the selected tenant runs metrics-generator with local-blocks and the query frontend's backend window covers the LCFL lookback.",
    },
    { key: "signoz_url", label: "SigNoz URL", kind: "url", echoFrom: "signoz_url", placeholder: "https://signoz.example.com" },
    { key: "signoz_api_key", label: "SigNoz API key", kind: "password", echoFrom: "signoz_api_key_mask" },
  ],
  prometheus: [
    { key: "prometheus_url", label: "Prometheus URL", kind: "url", echoFrom: "prometheus_url", placeholder: "https://prometheus.example.com" },
    { key: "prometheus_token", label: "Bearer token (optional)", kind: "password", echoFrom: "prometheus_token_mask" },
    { key: "prometheus_basic_auth_user", label: "Basic auth user (optional)", kind: "text", echoFrom: "prometheus_basic_auth_user" },
    { key: "prometheus_basic_auth_pass", label: "Basic auth password (optional)", kind: "password" },
  ],
  datadog: [
    { key: "datadog_api_key", label: "API key", kind: "password", echoFrom: "datadog_api_key_mask" },
    { key: "datadog_app_key", label: "Application key", kind: "password", echoFrom: "datadog_app_key_mask" },
    { key: "datadog_site", label: "Site", kind: "text", echoFrom: "datadog_site", placeholder: "datadoghq.com" },
  ],
  cloudwatch: [
    { key: "aws_access_key_id", label: "AWS access key ID", kind: "text", echoFrom: "aws_access_key_id" },
    { key: "aws_secret_access_key", label: "AWS secret access key", kind: "password", echoFrom: "aws_secret_access_key_mask" },
    { key: "aws_session_token", label: "Session token (optional, STS)", kind: "password" },
    { key: "aws_region", label: "Region", kind: "text", echoFrom: "aws_region", placeholder: "us-east-1" },
  ],
  gcp: [
    { key: "gcp_service_account_json", label: "Service account JSON", kind: "textarea", echoFrom: "gcp_service_account_mask" },
    { key: "gcp_project_id", label: "Project ID (optional, overrides JSON)", kind: "text", echoFrom: "gcp_project_id" },
  ],
  azure: [
    { key: "azure_tenant_id", label: "Tenant ID", kind: "text", echoFrom: "azure_tenant_id" },
    { key: "azure_client_id", label: "Client ID", kind: "text", echoFrom: "azure_client_id" },
    { key: "azure_client_secret", label: "Client secret", kind: "password", echoFrom: "azure_client_secret_mask" },
    { key: "azure_subscription_id", label: "Subscription ID", kind: "text", echoFrom: "azure_subscription_id" },
    { key: "azure_resource_uri", label: "Resource URI", kind: "text", echoFrom: "azure_resource_uri", placeholder: "/subscriptions/<sub>/resourceGroups/<rg>/providers/microsoft.insights/components/<app>" },
    { key: "azure_rate_per_series", label: "Negotiated $/series (optional)", kind: "text", echoFrom: "azure_rate_per_series" },
  ],
  mimir: [
    { key: "mimir_url", label: "Grafana Mimir URL", kind: "url", echoFrom: "mimir_url", placeholder: "https://mimir.example.com" },
    { key: "mimir_tenant_id", label: "Tenant ID / X-Scope-OrgID (optional)", kind: "password", echoFrom: "mimir_tenant_id_mask" },
    { key: "mimir_token", label: "Bearer token (optional)", kind: "password", echoFrom: "mimir_token_mask" },
  ],
  tempo: [
    { key: "tempo_url", label: "Grafana Tempo URL", kind: "url", echoFrom: "tempo_url", placeholder: "https://tempo.example.com" },
    { key: "tempo_tenant_id", label: "Tenant ID / X-Scope-OrgID (optional)", kind: "password", echoFrom: "tempo_tenant_id_mask" },
    { key: "tempo_token", label: "Bearer token (optional)", kind: "password", echoFrom: "tempo_token_mask" },
    { key: "tempo_basic_auth", label: "Basic auth user:password (optional)", kind: "password", echoFrom: "tempo_basic_auth_mask" },
    {
      key: "tempo_span_attr_guard",
      label: "Enable Tempo span-attribute cardinality queries",
      kind: "switch",
      echoFrom: "tempo_span_attr_guard",
      help: "Enable only after the selected tenant runs metrics-generator with local-blocks and the query frontend's backend window covers the LCFL lookback.",
    },
  ],
  signoz: [
    { key: "signoz_url", label: "SigNoz URL", kind: "url", echoFrom: "signoz_url", placeholder: "https://signoz.example.com" },
    { key: "signoz_api_key", label: "API key", kind: "password", echoFrom: "signoz_api_key_mask" },
  ],
};

// Browser-side fetch through the server proxy. The route handler at
// /api/proxy/integrations attaches the per-org license key server-side
// so the raw key never reaches this client component.
async function fetchLcflConfigsViaProxy(): Promise<LcflProviderConfig[]> {
  const res = await fetch("/api/proxy/integrations", { cache: "no-store" });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(err.error || `Failed: ${res.status}`);
  }
  const all = (await res.json()) as Array<LcflProviderConfig & { provider: string }>;
  const lcflSet = new Set<string>(LCFL_PROVIDERS);
  return all.filter((c) => lcflSet.has(c.provider)) as LcflProviderConfig[];
}

async function updateLcflConfigViaProxy(
  provider: LcflProvider,
  body: LcflProviderUpdate,
): Promise<LcflProviderConfig> {
  const res = await fetch(`/api/proxy/integrations/${provider}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(err.error || `Failed: ${res.status}`);
  }
  return (await res.json()) as LcflProviderConfig;
}

export function LcflProvidersSection({ isAdmin }: Props) {
  const [loading, setLoading] = useState(true);
  const [configs, setConfigs] = useState<Map<LcflProvider, LcflProviderConfig>>(new Map());
  const [expanded, setExpanded] = useState<LcflProvider | null>(null);
  const [otelGroupExpanded, setOtelGroupExpanded] = useState(false);
  const [saving, setSaving] = useState<LcflProvider | null>(null);
  const [formState, setFormState] = useState<Record<string, string>>({});
  const [clearState, setClearState] = useState<Record<string, boolean>>({});

  useEffect(() => {
    let cancelled = false;
    fetchLcflConfigsViaProxy()
      .then((rows) => {
        if (cancelled) return;
        const map = new Map<LcflProvider, LcflProviderConfig>();
        for (const row of rows) {
          map.set(row.provider, row);
        }
        setConfigs(map);
      })
      .catch((err) => {
        toast.error(`Failed to load LCFL providers: ${(err as Error).message}`);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleSave = async (provider: LcflProvider, nextEnabled: boolean) => {
    setSaving(provider);
    try {
      const body: LcflProviderUpdate = { enabled: nextEnabled };
      const cfg = configs.get(provider);
      // Copy any form fields the user populated into the body.
      const writable = body as unknown as Record<string, string | boolean>;
      for (const field of PROVIDER_FIELDS[provider]) {
        const fieldStateKey = `${provider}.${field.key}`;
        const v = formState[fieldStateKey];
        if (field.kind === "select") {
          const echoed = field.echoFrom ? cfg?.[field.echoFrom] : undefined;
          const selected =
            v ??
            (typeof echoed === "string" ? echoed : undefined) ??
            field.defaultValue;
          if (selected) {
            writable[field.key as string] = selected;
          }
          continue;
        }
        if (field.kind === "switch") {
          if (v !== undefined) {
            writable[field.key as string] = v === "1";
          }
          continue;
        }
        if (clearState[fieldStateKey]) {
          writable[field.key as string] = "";
        } else if (v !== undefined && v !== "") {
          writable[field.key as string] = v;
        }
      }
      const updated = await updateLcflConfigViaProxy(provider, body);
      setConfigs((prev) => {
        const next = new Map(prev);
        next.set(provider, updated);
        return next;
      });
      toast.success(`${PROVIDER_LABELS[provider]} ${nextEnabled ? "enabled" : "disabled"}`);
      setExpanded(null);
      // Drop any form values for this provider — masks are reloaded.
      setFormState((prev) => {
        const next = { ...prev };
        for (const field of PROVIDER_FIELDS[provider]) {
          delete next[`${provider}.${field.key}`];
        }
        return next;
      });
      setClearState((prev) => {
        const next = { ...prev };
        for (const field of PROVIDER_FIELDS[provider]) {
          delete next[`${provider}.${field.key}`];
        }
        return next;
      });
    } catch (err) {
      toast.error(`Failed to save ${PROVIDER_LABELS[provider]}: ${(err as Error).message}`);
    } finally {
      setSaving(null);
    }
  };

  const renderProviderCard = (provider: LcflProvider, nested = false) => {
    const cfg = configs.get(provider);
    const isExpanded = nested || expanded === provider;
    return (
      <div
        key={provider}
        className={
          nested
            ? "rounded-md border border-border bg-background p-3"
            : "rounded-lg border border-border bg-background p-4"
        }
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-semibold">
                {PROVIDER_LABELS[provider]}
              </h3>
              {cfg?.enabled && (
                <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs text-emerald-800">
                  enabled
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {PROVIDER_BLURBS[provider]}
            </p>
            {cfg && (
              <div className="mt-2 text-xs text-muted-foreground">
                {PROVIDER_FIELDS[provider]
                  .filter((f) => f.echoFrom)
                  .map((f) => {
                    const raw = cfg[f.echoFrom!] as string | boolean | undefined;
                    if (raw === undefined || raw === "" || raw === false) return null;
                    const value = typeof raw === "boolean" ? "enabled" : raw;
                    return (
                      <div key={f.key}>
                        <span className="font-mono">{f.label}:</span>{" "}
                        <span className="font-mono">{value}</span>
                      </div>
                    );
                  })}
              </div>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {isAdmin && !nested && (
              <button
                type="button"
                className="rounded-md border border-border px-3 py-1 text-xs hover:bg-muted"
                onClick={() => setExpanded(isExpanded ? null : provider)}
              >
                {isExpanded ? "Cancel" : cfg ? "Edit" : "Configure"}
              </button>
            )}
          </div>
        </div>

        {isExpanded && isAdmin && (
          <div className="mt-4 space-y-3 border-t border-border pt-4">
            {PROVIDER_FIELDS[provider].map((field) => {
              const fieldStateKey = `${provider}.${field.key}`;
              if (field.kind === "switch") {
                const checked =
                  formState[fieldStateKey] !== undefined
                    ? formState[fieldStateKey] === "1"
                    : Boolean(field.echoFrom && cfg?.[field.echoFrom]);
                return (
                  <div key={field.key} className="flex flex-col gap-1">
                    <label className="inline-flex items-start gap-2 text-xs font-medium text-muted-foreground">
                      <input
                        type="checkbox"
                        className="mt-0.5 h-3 w-3"
                        checked={checked}
                        onChange={(e) =>
                          setFormState((prev) => ({
                            ...prev,
                            [fieldStateKey]: e.target.checked ? "1" : "0",
                          }))
                        }
                      />
                      <span>{field.label}</span>
                    </label>
                    {field.help && (
                      <p className="pl-5 text-xs text-muted-foreground">
                        {field.help}
                      </p>
                    )}
                  </div>
                );
              }
              if (field.kind === "select") {
                return (
                  <div key={field.key} className="flex flex-col gap-1">
                    <label className="text-xs font-medium text-muted-foreground">
                      {field.label}
                    </label>
                    <select
                      className="rounded-md border border-border bg-background px-3 py-2 font-mono text-xs"
                      value={
                        formState[fieldStateKey] ??
                        (field.echoFrom && typeof cfg?.[field.echoFrom] === "string"
                          ? (cfg[field.echoFrom] as string)
                          : field.defaultValue ?? "")
                      }
                      onChange={(e) =>
                        setFormState((prev) => ({
                          ...prev,
                          [fieldStateKey]: e.target.value,
                        }))
                      }
                    >
                      {(field.options ?? []).map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                    {field.help && (
                      <p className="text-xs text-muted-foreground">
                        {field.help}
                      </p>
                    )}
                  </div>
                );
              }
              const willClear = clearState[fieldStateKey] === true;
              return (
                <div key={field.key} className="flex flex-col gap-1">
                  <div className="flex items-center justify-between gap-3">
                    <label className="text-xs font-medium text-muted-foreground">
                      {field.label}
                    </label>
                    <label className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                      <input
                        type="checkbox"
                        className="h-3 w-3"
                        checked={willClear}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setClearState((prev) => ({
                            ...prev,
                            [fieldStateKey]: checked,
                          }));
                          if (checked) {
                            setFormState((prev) => {
                              const next = { ...prev };
                              delete next[fieldStateKey];
                              return next;
                            });
                          }
                        }}
                      />
                      Clear
                    </label>
                  </div>
                  {field.kind === "textarea" ? (
                    <textarea
                      className="rounded-md border border-border bg-background px-3 py-2 font-mono text-xs"
                      rows={6}
                      placeholder={field.placeholder ?? "(leave blank to keep existing)"}
                      value={formState[fieldStateKey] ?? ""}
                      disabled={willClear}
                      onChange={(e) =>
                        setFormState((prev) => ({
                          ...prev,
                          [fieldStateKey]: e.target.value,
                        }))
                      }
                    />
                  ) : (
                    <input
                      type={
                        field.kind === "password"
                          ? "password"
                          : field.kind === "url"
                            ? "url"
                            : "text"
                      }
                      className="rounded-md border border-border bg-background px-3 py-2 font-mono text-xs"
                      placeholder={field.placeholder ?? "(leave blank to keep existing)"}
                      value={formState[fieldStateKey] ?? ""}
                      disabled={willClear}
                      onChange={(e) =>
                        setFormState((prev) => ({
                          ...prev,
                          [fieldStateKey]: e.target.value,
                        }))
                      }
                    />
                  )}
                </div>
              );
            })}
            <div className="flex items-center gap-2 pt-2">
              <button
                type="button"
                className="inline-flex items-center gap-1 rounded-md bg-primary px-3 py-1.5 text-xs text-primary-foreground hover:opacity-90 disabled:opacity-50"
                disabled={saving === provider}
                onClick={() => handleSave(provider, true)}
              >
                {saving === provider ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Save className="h-3 w-3" />
                )}
                Save &amp; enable
              </button>
              {cfg?.enabled && (
                <button
                  type="button"
                  className="inline-flex items-center gap-1 rounded-md border border-border px-3 py-1.5 text-xs hover:bg-muted disabled:opacity-50"
                  disabled={saving === provider}
                  onClick={() => handleSave(provider, false)}
                >
                  Save &amp; disable
                </button>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              Empty inputs leave existing values untouched. Sensitive fields
              (tokens, secrets, tenant IDs, service-account JSON) are encrypted
              at rest. Dashboard responses return masked summaries, not cleartext
              values. Saving a configuration does not run a provider connectivity
              test. Check Clear to remove a saved value.
            </p>
          </div>
        )}
      </div>
    );
  };

  if (loading) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Live Cardinality Feedback Providers</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex items-center text-sm text-muted-foreground">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            Loading provider config…
          </div>
        </CardContent>
      </Card>
    );
  }

  const otelEnabledProviders = OTEL_BACKEND_PROVIDERS.filter(
    (provider) => configs.get(provider)?.enabled,
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle>Live Cardinality Feedback Providers</CardTitle>
        <p className="text-sm text-muted-foreground">
          Enterprise organizations can connect a telemetry provider for
          post-classification cardinality verification. Choose Save and enable
          to make a dashboard-managed configuration available to authenticated
          Enterprise scans. Local environment variables take precedence as a
          complete provider tuple and are never mixed with saved dashboard values.
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        {PRIMARY_LCFL_PROVIDERS.map((provider) => renderProviderCard(provider))}
        <div className="rounded-lg border border-border bg-background p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <h3 className="text-base font-semibold">
                Grafana Stack &amp; OTel backends: Mimir, Tempo, and SigNoz
              </h3>
              <p className="mt-1 text-xs text-muted-foreground">
                Configure reusable backend connections here. Select the route in
                the OpenTelemetry router card for dashboard-managed scans, or use
                MG_OTEL_BACKEND with a complete local provider configuration.
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                {otelEnabledProviders.length > 0 ? (
                  otelEnabledProviders.map((provider) => (
                    <span
                      key={provider}
                      className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs text-emerald-800"
                    >
                      {PROVIDER_LABELS[provider]} enabled
                    </span>
                  ))
                ) : (
                  <span className="text-xs text-muted-foreground">
                    No OTel backend is enabled.
                  </span>
                )}
              </div>
            </div>
            {isAdmin && (
              <button
                type="button"
                className="shrink-0 rounded-md border border-border px-3 py-1 text-xs hover:bg-muted"
                onClick={() => setOtelGroupExpanded((value) => !value)}
              >
                {otelGroupExpanded ? "Collapse" : "Configure"}
              </button>
            )}
          </div>
          {otelGroupExpanded && isAdmin && (
            <div className="mt-4 space-y-3 border-t border-border pt-4">
              {OTEL_BACKEND_PROVIDERS.map((provider) =>
                renderProviderCard(provider, true),
              )}
            </div>
          )}
        </div>
        {!isAdmin && (
          <p className="text-xs text-muted-foreground">
            Only organization admins can configure LCFL providers. Contact
            your admin if you need to change these settings.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
