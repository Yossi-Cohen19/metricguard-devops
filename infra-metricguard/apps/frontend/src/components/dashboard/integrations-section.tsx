"use client";

import { useState, useEffect } from "react";
import { Loader2, MessageSquare, TicketCheck } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

interface Props {
  isAdmin: boolean;
}

interface IntegrationToggle {
  id: string;
  name: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
  enabled: boolean;
  saving: boolean;
}

const INTEGRATIONS_META: Record<string, { name: string; description: string; icon: React.ComponentType<{ className?: string }> }> = {
  jira: {
    name: "Jira — Auto-Create Tickets",
    description: "Automatically create Jira issues for CRITICAL findings on scan upload",
    icon: TicketCheck,
  },
  slack: {
    name: "Slack — Alert Cards",
    description: "Send alert cards to a channel when critical risks are detected",
    icon: MessageSquare,
  },
};

export function IntegrationsSection({ isAdmin }: Props) {
  const [integrations, setIntegrations] = useState<IntegrationToggle[]>([
    { id: "jira", ...INTEGRATIONS_META.jira, enabled: false, saving: false },
    { id: "slack", ...INTEGRATIONS_META.slack, enabled: false, saving: false },
  ]);
  const [loaded, setLoaded] = useState(false);
  type FetchError = { kind: "missing-key" | "transient" | "unknown"; message: string };
  const [fetchError, setFetchError] = useState<FetchError | null>(null);

  // Load current toggle states from the API. Distinguishes:
  //   - 401 → license key missing (user-actionable)
  //   - 502/503/504 / network → upstream transient (try again)
  //   - other 4xx/5xx → unknown (show raw status)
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
      .then((configs: { provider: string; enabled: boolean }[]) => {
        if (Array.isArray(configs)) {
          setIntegrations((prev) =>
            prev.map((i) => {
              const remote = configs.find((c) => c.provider === i.id);
              return remote ? { ...i, enabled: remote.enabled } : i;
            })
          );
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

  const handleToggle = async (id: string) => {
    if (!isAdmin) return;

    const target = integrations.find((i) => i.id === id);
    if (!target) return;
    const newEnabled = !target.enabled;

    // Optimistic update + saving indicator
    setIntegrations((prev) =>
      prev.map((i) => (i.id === id ? { ...i, enabled: newEnabled, saving: true } : i))
    );

    try {
      const res = await fetch(`/api/proxy/integrations/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: newEnabled }),
      });

      if (!res.ok) {
        // Revert on failure
        setIntegrations((prev) =>
          prev.map((i) => (i.id === id ? { ...i, enabled: !newEnabled, saving: false } : i))
        );
        return;
      }
    } catch {
      setIntegrations((prev) =>
        prev.map((i) => (i.id === id ? { ...i, enabled: !newEnabled, saving: false } : i))
      );
      return;
    }

    setIntegrations((prev) =>
      prev.map((i) => (i.id === id ? { ...i, saving: false } : i))
    );
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Integrations</CardTitle>
        <p className="text-sm text-muted-foreground">
          Connect MetricGuard to your existing tools for automated workflows.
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
        {integrations.map((integration) => (
          <div
            key={integration.id}
            className="flex items-center justify-between rounded-lg border p-4"
          >
            <div className="flex items-center gap-3">
              <integration.icon className="h-5 w-5 text-muted-foreground" />
              <div>
                <p className="font-medium text-sm">{integration.name}</p>
                <p className="text-xs text-muted-foreground">
                  {integration.description}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {integration.saving && (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
              )}
              <button
                onClick={() => handleToggle(integration.id)}
                disabled={!isAdmin || !loaded || integration.saving}
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                  integration.enabled ? "bg-primary" : "bg-muted"
                } ${!isAdmin ? "cursor-not-allowed opacity-50" : "cursor-pointer"}`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                    integration.enabled ? "translate-x-6" : "translate-x-1"
                  }`}
                />
              </button>
            </div>
          </div>
        ))}

        {!isAdmin && (
          <p className="text-xs text-muted-foreground">
            Contact your organization admin to configure integrations.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
