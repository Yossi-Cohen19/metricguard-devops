"use client";

import { useState, useEffect } from "react";
import { Loader2, MessageSquare, TicketCheck, Save, X } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { toast } from "sonner";

interface Props {
  isAdmin: boolean;
}

interface IntegrationState {
  enabled: boolean;
  saving: boolean;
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
  slack_webhook_url_mask?: string;
  jira_base_url?: string;
  jira_email?: string;
  jira_api_token_mask?: string;
  jira_project_key?: string;
}

export function IntegrationsSection({ isAdmin }: Props) {
  const [slack, setSlack] = useState<IntegrationState>({ enabled: false, saving: false });
  const [jira, setJira] = useState<IntegrationState>({ enabled: false, saving: false });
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
              setSlack({ enabled: c.enabled, saving: false, slackWebhookMask: c.slack_webhook_url_mask });
            }
            if (c.provider === "jira") {
              setJira({
                enabled: c.enabled,
                saving: false,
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
  const saveSlack = async (enabled: boolean, webhookURL?: string) => {
    if (!isAdmin) return;
    setSlack((prev) => ({ ...prev, saving: true }));

    const body: { enabled: boolean; webhook_url?: string } = { enabled };
    if (webhookURL !== undefined) body.webhook_url = webhookURL;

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
    creds?: { baseURL: string; email: string; apiToken: string; projectKey: string },
  ) => {
    if (!isAdmin) return;
    setJira((prev) => ({ ...prev, saving: true }));

    const body: {
      enabled: boolean;
      jira_base_url?: string;
      jira_email?: string;
      jira_api_token?: string;
      jira_project_key?: string;
    } = { enabled };
    if (creds) {
      body.jira_base_url = creds.baseURL;
      body.jira_email = creds.email;
      body.jira_api_token = creds.apiToken;
      body.jira_project_key = creds.projectKey;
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
    <Card>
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
        <div className="rounded-lg border p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <TicketCheck className="h-5 w-5 text-muted-foreground" />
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
              {jira.saving && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />}
              <button
                onClick={onJiraToggle}
                disabled={!isAdmin || !loaded || jira.saving}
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
                      baseURL: jiraInputs.baseURL.trim(),
                      email: jiraInputs.email.trim(),
                      apiToken: jiraInputs.apiToken.trim(),
                      projectKey: jiraInputs.projectKey.trim().toUpperCase(),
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
        </div>

        {/* Slack row */}
        <div className="rounded-lg border p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <MessageSquare className="h-5 w-5 text-muted-foreground" />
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
              {slack.saving && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />}
              <button
                onClick={onSlackToggle}
                disabled={!isAdmin || !loaded || slack.saving}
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
                  onClick={() => saveSlack(true, slackUrlInput.trim())}
                  disabled={!slackUrlInput.trim() || slack.saving}
                  className="text-xs inline-flex items-center gap-1 rounded-md bg-primary px-3 py-1.5 text-primary-foreground disabled:opacity-50 cursor-pointer"
                >
                  <Save className="h-3 w-3" /> Save & Enable
                </button>
              </div>
            </div>
          )}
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
