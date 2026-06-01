'use client';

import useSWR from 'swr';

interface Props { provider: 'slack' | 'jira' }

const fetcher = (url: string) => fetch(url).then((r) => r.json());

function relativeTime(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

export function IntegrationLastFired({ provider }: Props) {
  const { data } = useSWR<{ last_fired_at: string | null; last_reference: string | null }>(
    `/api/proxy/integrations/${provider}/last`,
    fetcher,
    {
      revalidateOnFocus: true,
      revalidateOnReconnect: true,
      refreshInterval: 0,
      dedupingInterval: 30_000,
    },
  );
  if (!data?.last_fired_at) return null;
  const refLabel = data.last_reference ? ` · ${data.last_reference}` : '';
  return (
    <p className="mt-1 text-xs text-muted-foreground">
      Last alert: {relativeTime(data.last_fired_at)}{refLabel}
    </p>
  );
}
