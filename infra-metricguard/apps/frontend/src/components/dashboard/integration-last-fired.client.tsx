'use client';

// Spec §8.2(c) — heartbeat fetched from GET /api/proxy/integrations/{provider}/last.
// SWR focus-revalidation only (no polling) so we don't burn the API on
// background tabs. Renders 'Last alert: 2h ago — Jira MG-1247' or the
// interim empty-state copy per Gap 2.
//
// DELTA (Plan 4 Phase 3 Inc 11.5): backend column + endpoint deferred to
// the parallel SaaS session (migration 030_integration_last_alert_at.sql +
// IntegrationsHandler.Last). Until those land, the upstream returns 404 —
// the fetcher throws and the widget shows the "Never · enable & Send test"
// empty-state line. Once SaaS ships, no frontend change is required.

import useSWR from 'swr';

interface Props {
  provider: 'jira' | 'slack';
}

const LABEL: Record<Props['provider'], string> = { jira: 'Jira', slack: 'Slack' };

async function fetcher(url: string) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status}`);
  return r.json() as Promise<{ at: string | null; ref: string }>;
}

function relativeFrom(now: number, at: number): string {
  const ms = Math.max(0, now - at);
  const min = Math.round(ms / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min}m ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}

export function IntegrationLastFired({ provider }: Props) {
  const { data, error, isLoading } = useSWR(
    `/api/proxy/integrations/${provider}/last`,
    fetcher,
    {
      revalidateOnFocus: true,
      revalidateOnReconnect: true,
      refreshInterval: 0,
      shouldRetryOnError: false,
    },
  );
  const label = LABEL[provider];
  if (isLoading && !data && !error) {
    return (
      <p data-testid="last-fired" className="text-xs text-muted-foreground/70 tabular-nums">
        Last alert: …
      </p>
    );
  }
  // 404 / network error → show empty-state placeholder (backend not yet shipped).
  if (error || !data || !data.at) {
    return (
      <p data-testid="last-fired" className="text-xs text-muted-foreground/70 tabular-nums">
        Last alert: never · enable & Send test
      </p>
    );
  }
  const rel = relativeFrom(Date.now(), new Date(data.at).getTime());
  return (
    <p data-testid="last-fired" className="text-xs text-muted-foreground/80 tabular-nums">
      Last alert: {rel} — {label} {data.ref}
    </p>
  );
}
