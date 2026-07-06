"use client";

import { useState, useEffect } from "react";
import { Loader2, Save, X } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { toast } from "sonner";
import { IntegrationTestButton } from "./integration-test-button.client";
import { IntegrationLastFired } from "./integration-last-fired.client";
// Plan 4 Phase 3 Inc 11.5 (DELTA): IntegrationLastFired re-mounted as a
// frontend-only widget. Backend column (integration_configs.last_alert_at)
// + GET /api/v1/integrations/{provider}/last endpoint deferred to the
// parallel SaaS session (migration 030). Until those land, the upstream
// returns 404 and the widget gracefully shows its empty-state placeholder.

interface Props {
  isAdmin: boolean;
}

type Severity = "critical" | "high" | "medium" | "low" | "info";

const SEVERITY_LABELS: Record<Severity, string> = {
  critical: "Critical only",
  high: "High & above",
  medium: "Medium & above",
  low: "Low & above",
  info: "All findings",
};
const SEVERITY_OPTIONS: Severity[] = ["critical", "high", "medium", "low", "info"];

interface IntegrationState {
  enabled: boolean;
  saving: boolean;
  minSeverity: Severity;
  // Slack:
  slackWebhookMask?: string;
  // Jira:
  jiraBaseURL?: string;
  jiraEmail?: string;
  jiraTokenMask?: string;
  jiraProjectKey?: string;
}

interface RemoteConfig {
  provider: string;
  enabled: boolean;
  min_severity?: string;
  slack_webhook_url_mask?: string;
  jira_base_url?: string;
  jira_email?: string;
  jira_api_token_mask?: string;
  jira_project_key?: string;
}

function asSeverity(s: string | undefined): Severity {
  if (s === "high" || s === "medium" || s === "low" || s === "info" || s === "critical") return s;
  return "critical";
}

export function IntegrationsSection({ isAdmin }: Props) {
  const [slack, setSlack] = useState<IntegrationState>({ enabled: false, saving: false, minSeverity: "critical" });
  const [jira, setJira] = useState<IntegrationState>({ enabled: false, saving: false, minSeverity: "critical" });
  const [editingSlack, setEditingSlack] = useState(false);
  const [editingJira, setEditingJira] = useState(false);
  const [slackUrlInput, setSlackUrlInput] = useState("");
  const [jiraInputs, setJiraInputs] = useState({ baseURL: "", email: "", apiToken: "", projectKey: "" });
  const [loaded, setLoaded] = useState(false);
  type FetchError = { kind: "missing-key" | "transient" | "unknown"; message: string };
  const [fetchError, setFetchError] = useState<FetchError | null>(null);

  useEffect(() => {
    const controller = new AbortController();

    fetch("/api/proxy/integrations", { signal: controller.signal })
      .then(async (r) => {
        if (r.status === 401) {
          throw Object.assign(new Error(
            "Your license key isn't ready yet. Refresh the page or finish setting up your organisation to enable integrations."
          ), { kind: "missing-key" as const });
        }
        if (r.status === 502 || r.status === 503 || r.status === 504) {
          throw Object.assign(new Error(
            "MetricGuard is temporarily unavailable. Try again in a moment."
          ), { kind: "transient" as const });
        }
        if (!r.ok) {
          throw Object.assign(new Error(
            `Couldn't load integrations (HTTP ${r.status}). Please contact support if this persists.`
          ), { kind: "unknown" as const });
        }
        return r.json();
      })
      .then((configs: RemoteConfig[]) => {
        if (Array.isArray(configs)) {
          for (const c of configs) {
            if (c.provider === "slack") {
              setSlack({
                enabled: c.enabled,
                saving: false,
                minSeverity: asSeverity(c.min_severity),
                slackWebhookMask: c.slack_webhook_url_mask,
              });
            }
            if (c.provider === "jira") {
              setJira({
                enabled: c.enabled,
                saving: false,
                minSeverity: asSeverity(c.min_severity),
                jiraBaseURL: c.jira_base_url,
                jiraEmail: c.jira_email,
                jiraTokenMask: c.jira_api_token_mask,
                jiraProjectKey: c.jira_project_key,
              });
            }
          }
        }
        setLoaded(true);
      })
      .catch((err: Error & { kind?: FetchError["kind"] }) => {
        if (err.name === "AbortError") return;
        const kind: FetchError["kind"] = err.kind ?? "transient";
        const message = err.kind
          ? err.message
          : "Couldn't reach MetricGuard. Check your network and try again.";
        setFetchError({ kind, message });
        setLoaded(true);
      });

    return () => controller.abort();
  }, []);

  // Save Slack config — used both for enabling-with-URL and for editing the URL.
  const saveSlack = async (
    enabled: boolean,
    opts: { webhookURL?: string; minSeverity?: Severity } = {},
  ) => {
    if (!isAdmin) return;
    setSlack((prev) => ({ ...prev, saving: true }));

    const body: { enabled: boolean; webhook_url?: string; min_severity?: Severity } = { enabled };
    if (opts.webhookURL !== undefined) body.webhook_url = opts.webhookURL;
    if (opts.minSeverity !== undefined) body.min_severity = opts.minSeverity;

    try {
      const res = await fetch("/api/proxy/integrations/slack", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        toast.error(err.error || `Slack save failed (${res.status})`);
        setSlack((prev) => ({ ...prev, saving: false }));
        return;
      }
      const data = await res.json();
      setSlack({
        enabled: data.enabled,
        saving: false,
        minSeverity: asSeverity(data.min_severity),
        slackWebhookMask: data.slack_webhook_url_mask,
      });
      setEditingSlack(false);
      setSlackUrlInput("");
      toast.success(enabled ? "Slack alerts enabled" : "Slack alerts disabled");
    } catch {
      toast.error("Couldn't reach MetricGuard");
      setSlack((prev) => ({ ...prev, saving: false }));
    }
  };

  const saveJira = async (
    enabled: boolean,
    opts: {
      creds?: { baseURL: string; email: string; apiToken: string; projectKey: string };
      minSeverity?: Severity;
    } = {},
  ) => {
    if (!isAdmin) return;
    setJira((prev) => ({ ...prev, saving: true }));

    const body: {
      enabled: boolean;
      min_severity?: Severity;
      jira_base_url?: string;
      jira_email?: string;
      jira_api_token?: string;
      jira_project_key?: string;
    } = { enabled };
    if (opts.minSeverity !== undefined) body.min_severity = opts.minSeverity;
    if (opts.creds) {
      body.jira_base_url = opts.creds.baseURL;
      body.jira_email = opts.creds.email;
      body.jira_api_token = opts.creds.apiToken;
      body.jira_project_key = opts.creds.projectKey;
    }

    try {
      const res = await fetch("/api/proxy/integrations/jira", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        toast.error(err.error || `Jira save failed (${res.status})`);
        setJira((prev) => ({ ...prev, saving: false }));
        return;
      }
      const data = await res.json();
      setJira({
        enabled: data.enabled,
        saving: false,
        minSeverity: asSeverity(data.min_severity),
        jiraBaseURL: data.jira_base_url,
        jiraEmail: data.jira_email,
        jiraTokenMask: data.jira_api_token_mask,
        jiraProjectKey: data.jira_project_key,
      });
      setEditingJira(false);
      setJiraInputs({ baseURL: "", email: "", apiToken: "", projectKey: "" });
      toast.success(enabled ? "Jira tickets enabled" : "Jira tickets disabled");
    } catch {
      toast.error("Couldn't reach MetricGuard");
      setJira((prev) => ({ ...prev, saving: false }));
    }
  };

  // Toggle row UX: clicking the switch when no creds → opens config form.
  // Clicking when creds present → toggles enabled state, no form.
  const onSlackToggle = () => {
    if (!isAdmin) return;
    if (!slack.enabled && !slack.slackWebhookMask) {
      setEditingSlack(true);
      return;
    }
    saveSlack(!slack.enabled);
  };

  const onJiraToggle = () => {
    if (!isAdmin) return;
    const hasCreds = jira.jiraBaseURL && jira.jiraEmail && jira.jiraTokenMask && jira.jiraProjectKey;
    if (!jira.enabled && !hasCreds) {
      setEditingJira(true);
      return;
    }
    saveJira(!jira.enabled);
  };

  return (
    <Card className="border-border/80 bg-card/70 shadow-[0_18px_80px_rgba(15,23,42,0.16)] backdrop-blur">
      <CardHeader>
        <CardTitle className="text-base">Integrations</CardTitle>
        <p className="text-sm text-muted-foreground">
          Connect MetricGuard to your existing tools for automated workflows. Alerts go only to channels you configure here — never anywhere else.
        </p>
      </CardHeader>
      <CardContent className="space-y-3">
        {fetchError && (
          <div
            className={
              fetchError.kind === "transient"
                ? "rounded-lg border border-warning/30 bg-warning/5 p-3 text-sm text-warning"
                : fetchError.kind === "missing-key"
                ? "rounded-lg border border-primary/20 bg-primary/5 p-3 text-sm text-primary"
                : "rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive"
            }
          >
            {fetchError.message}
          </div>
        )}

        {/* Jira row */}
        <div className="rounded-lg border border-border/80 bg-background/45 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#2684FF]/30 bg-[#2684FF]/10">
                <JiraBrandIcon className="h-5 w-5" />
              </div>
              <div>
                <p className="font-medium text-sm">Jira — Auto-Create Tickets</p>
                <p className="text-xs text-muted-foreground">
                  Automatically create Jira issues for CRITICAL findings on scan upload
                </p>
                {jira.enabled && jira.jiraBaseURL && (
                  <p className="text-xs text-muted-foreground/80 mt-1 tabular-nums">
                    {jira.jiraBaseURL} · {jira.jiraProjectKey} · token {jira.jiraTokenMask}
                  </p>
                )}
              </div>
            </div>
            <div className="flex items-center gap-2">
              {jira.enabled && jira.jiraBaseURL && (
                <button
                  onClick={() => {
                    setJiraInputs({
                      baseURL: jira.jiraBaseURL || "",
                      email: jira.jiraEmail || "",
                      apiToken: "",
                      projectKey: jira.jiraProjectKey || "",
                    });
                    setEditingJira(true);
                  }}
                  className="text-xs text-muted-foreground underline-offset-4 hover:underline cursor-pointer"
                  disabled={!isAdmin}
                >
                  Edit
                </button>
              )}
              {jira.enabled && (
                <select
                  value={jira.minSeverity}
                  onChange={(e) => saveJira(true, { minSeverity: e.target.value as Severity })}
                  disabled={!isAdmin || jira.saving}
                  className="text-xs rounded-md border bg-background px-2 py-1 cursor-pointer disabled:opacity-50"
                  title="Minimum severity that creates a Jira ticket"
                >
                  {SEVERITY_OPTIONS.map((s) => (
                    <option key={s} value={s}>
                      {SEVERITY_LABELS[s]}
                    </option>
                  ))}
                </select>
              )}
              {jira.saving && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />}
              <button
                type="button"
                onClick={onJiraToggle}
                disabled={!isAdmin || !loaded || jira.saving}
                aria-label={jira.enabled ? "Disable Jira integration" : "Enable Jira integration"}
                aria-pressed={jira.enabled}
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                  jira.enabled ? "bg-primary" : "bg-muted"
                } ${!isAdmin ? "cursor-not-allowed opacity-50" : "cursor-pointer"}`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                    jira.enabled ? "translate-x-6" : "translate-x-1"
                  }`}
                />
              </button>
            </div>
          </div>

          {editingJira && (
            <div className="border-t pt-3 space-y-2">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  placeholder="Base URL — https://yourco.atlassian.net"
                  value={jiraInputs.baseURL}
                  onChange={(e) => setJiraInputs({ ...jiraInputs, baseURL: e.target.value })}
                  className="rounded-md border bg-background px-3 py-1.5 text-sm font-mono"
                />
                <input
                  type="email"
                  placeholder="Email — bot@yourco.com"
                  value={jiraInputs.email}
                  onChange={(e) => setJiraInputs({ ...jiraInputs, email: e.target.value })}
                  className="rounded-md border bg-background px-3 py-1.5 text-sm"
                />
                <input
                  type="password"
                  placeholder="API token (id.atlassian.com → Manage account → API tokens)"
                  value={jiraInputs.apiToken}
                  onChange={(e) => setJiraInputs({ ...jiraInputs, apiToken: e.target.value })}
                  className="rounded-md border bg-background px-3 py-1.5 text-sm font-mono"
                />
                <input
                  type="text"
                  placeholder="Project key — e.g. MG"
                  value={jiraInputs.projectKey}
                  onChange={(e) => setJiraInputs({ ...jiraInputs, projectKey: e.target.value.toUpperCase() })}
                  className="rounded-md border bg-background px-3 py-1.5 text-sm font-mono"
                />
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  onClick={() => {
                    setEditingJira(false);
                    setJiraInputs({ baseURL: "", email: "", apiToken: "", projectKey: "" });
                  }}
                  className="text-xs text-muted-foreground inline-flex items-center gap-1 px-3 py-1.5 cursor-pointer"
                >
                  <X className="h-3 w-3" /> Cancel
                </button>
                <button
                  onClick={() =>
                    saveJira(true, {
                      creds: {
                        baseURL: jiraInputs.baseURL.trim(),
                        email: jiraInputs.email.trim(),
                        apiToken: jiraInputs.apiToken.trim(),
                        projectKey: jiraInputs.projectKey.trim().toUpperCase(),
                      },
                    })
                  }
                  disabled={
                    !jiraInputs.baseURL.trim() ||
                    !jiraInputs.email.trim() ||
                    !jiraInputs.apiToken.trim() ||
                    !jiraInputs.projectKey.trim() ||
                    jira.saving
                  }
                  className="text-xs inline-flex items-center gap-1 rounded-md bg-primary px-3 py-1.5 text-primary-foreground disabled:opacity-50 cursor-pointer"
                >
                  <Save className="h-3 w-3" /> Save & Enable
                </button>
              </div>
            </div>
          )}

          <div className="mt-3 flex items-center gap-3">
            <IntegrationTestButton
              provider="jira"
              enabled={jira.enabled}
              hasCredentials={!!jira.jiraTokenMask && !!jira.jiraBaseURL}
            />
            <IntegrationLastFired provider="jira" />
          </div>
        </div>

        {/* Slack row */}
        <div className="rounded-lg border border-border/80 bg-background/45 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 bg-background/50">
                <SlackBrandIcon className="h-5 w-5" />
              </div>
              <div>
                <p className="font-medium text-sm">Slack — Alert Cards</p>
                <p className="text-xs text-muted-foreground">
                  Send a scan-summary card to your channel after every upload with critical findings
                </p>
                {slack.enabled && slack.slackWebhookMask && (
                  <p className="text-xs text-muted-foreground/80 mt-1 tabular-nums">
                    Webhook: {slack.slackWebhookMask}
                  </p>
                )}
              </div>
            </div>
            <div className="flex items-center gap-2">
              {slack.enabled && slack.slackWebhookMask && (
                <button
                  onClick={() => setEditingSlack(true)}
                  className="text-xs text-muted-foreground underline-offset-4 hover:underline cursor-pointer"
                  disabled={!isAdmin}
                >
                  Edit
                </button>
              )}
              {slack.enabled && (
                <select
                  value={slack.minSeverity}
                  onChange={(e) => saveSlack(true, { minSeverity: e.target.value as Severity })}
                  disabled={!isAdmin || slack.saving}
                  className="text-xs rounded-md border bg-background px-2 py-1 cursor-pointer disabled:opacity-50"
                  title="Minimum severity that fires a Slack alert"
                >
                  {SEVERITY_OPTIONS.map((s) => (
                    <option key={s} value={s}>
                      {SEVERITY_LABELS[s]}
                    </option>
                  ))}
                </select>
              )}
              {slack.saving && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />}
              <button
                type="button"
                onClick={onSlackToggle}
                disabled={!isAdmin || !loaded || slack.saving}
                aria-label={slack.enabled ? "Disable Slack integration" : "Enable Slack integration"}
                aria-pressed={slack.enabled}
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                  slack.enabled ? "bg-primary" : "bg-muted"
                } ${!isAdmin ? "cursor-not-allowed opacity-50" : "cursor-pointer"}`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                    slack.enabled ? "translate-x-6" : "translate-x-1"
                  }`}
                />
              </button>
            </div>
          </div>

          {editingSlack && (
            <div className="border-t pt-3 space-y-2">
              <input
                type="url"
                placeholder="https://hooks.slack.com/services/T.../B.../..."
                value={slackUrlInput}
                onChange={(e) => setSlackUrlInput(e.target.value)}
                className="w-full rounded-md border bg-background px-3 py-1.5 text-sm font-mono"
              />
              <p className="text-xs text-muted-foreground">
                Get a webhook URL: Slack → Apps → Incoming Webhooks → Add to channel
              </p>
              <div className="flex items-center justify-end gap-2">
                <button
                  onClick={() => {
                    setEditingSlack(false);
                    setSlackUrlInput("");
                  }}
                  className="text-xs text-muted-foreground inline-flex items-center gap-1 px-3 py-1.5 cursor-pointer"
                >
                  <X className="h-3 w-3" /> Cancel
                </button>
                <button
                  onClick={() => saveSlack(true, { webhookURL: slackUrlInput.trim() })}
                  disabled={!slackUrlInput.trim() || slack.saving}
                  className="text-xs inline-flex items-center gap-1 rounded-md bg-primary px-3 py-1.5 text-primary-foreground disabled:opacity-50 cursor-pointer"
                >
                  <Save className="h-3 w-3" /> Save & Enable
                </button>
              </div>
            </div>
          )}

          <div className="mt-3 flex items-center gap-3">
            <IntegrationTestButton
              provider="slack"
              enabled={slack.enabled}
              hasCredentials={!!slack.slackWebhookMask}
            />
            <IntegrationLastFired provider="slack" />
          </div>
        </div>

        {!isAdmin && (
          <p className="text-xs text-muted-foreground">
            Contact your organization admin to configure integrations.
          </p>
        )}
      </CardContent>
    </Card>
  );
}

function JiraBrandIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className={className}>
      <path
        fill="#2684FF"
        d="M28.7 14.6 17.4 3.3 16.3 2.2 7.8 10.7l5.7 5.7 2.8 2.8 8.5 8.5 8.5-8.5-4.6-4.6Z"
      />
      <path
        fill="url(#jira-gradient-a)"
        d="M16.3 10.7 7.8 2.2 3.3 6.7c-1.4 1.4-1.4 3.7 0 5.1l5.8 5.8 7.2-6.9Z"
      />
      <path
        fill="url(#jira-gradient-b)"
        d="M16.3 19.2 9.1 26.4l3.5 3.5c1.4 1.4 3.7 1.4 5.1 0l3.5-3.5-4.9-7.2Z"
      />
      <defs>
        <linearGradient id="jira-gradient-a" x1="12.2" x2="4.7" y1="9.3" y2="9.3" gradientUnits="userSpaceOnUse">
          <stop stopColor="#0052CC" />
          <stop offset="1" stopColor="#2684FF" />
        </linearGradient>
        <linearGradient id="jira-gradient-b" x1="18.2" x2="11.5" y1="22.5" y2="29.2" gradientUnits="userSpaceOnUse">
          <stop stopColor="#0052CC" />
          <stop offset="1" stopColor="#2684FF" />
        </linearGradient>
      </defs>
    </svg>
  );
}

function SlackBrandIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className={className}>
      <rect width="6.8" height="14" x="12.6" y="2" fill="#36C5F0" rx="3.4" />
      <rect width="14" height="6.8" x="16" y="12.6" fill="#2EB67D" rx="3.4" />
      <rect width="6.8" height="14" x="12.6" y="16" fill="#ECB22E" rx="3.4" />
      <rect width="14" height="6.8" x="2" y="12.6" fill="#E01E5A" rx="3.4" />
      <circle cx="9.2" cy="5.4" r="3.4" fill="#36C5F0" />
      <circle cx="26.6" cy="9.2" r="3.4" fill="#2EB67D" />
      <circle cx="22.8" cy="26.6" r="3.4" fill="#ECB22E" />
      <circle cx="5.4" cy="22.8" r="3.4" fill="#E01E5A" />
    </svg>
  );
}
