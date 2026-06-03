'use client';

import { useEffect, useState } from 'react';

export type ActivityEvent = {
  id: string;
  ts: string;
  kind: 'finding.new' | 'finding.resolved' | 'scan.completed' | 'policy.violation';
  actor: string;
  summary: string;
};

const MAX_EVENTS = 50;

function pulseClass(kind: ActivityEvent['kind']): string {
  if (kind === 'finding.new' || kind === 'policy.violation') return 'mg-pulse-danger';
  if (kind === 'finding.resolved') return 'mg-pulse-success';
  return 'mg-pulse-neutral';
}

export function ActivityFeed({ streamUrl }: { streamUrl: string }) {
  const [events, setEvents] = useState<ActivityEvent[]>([]);

  useEffect(() => {
    const es = new EventSource(streamUrl);
    es.onmessage = (e) => {
      try {
        const ev = JSON.parse(e.data) as Partial<ActivityEvent>;
        // Audit batch rank=15 — defensive schema guard. The pre-fix wire
        // format from /api/ticker/stream returned a {atRiskDollars,timestamp}
        // payload that produced an undefined-keyed React row + a noisy
        // console error. Drop any frame missing the required ActivityEvent
        // fields silently rather than rendering garbage.
        if (!ev?.id || !ev?.kind || !ev?.ts) return;
        setEvents((prev) => [ev as ActivityEvent, ...prev].slice(0, MAX_EVENTS));
      } catch { /* ignore malformed */ }
    };
    // rank=67: log SSE errors at WARN level. The browser EventSource will
    // auto-reconnect on transport drops; surfacing the error lets ops
    // distinguish "user closed the tab" from "stream is genuinely broken".
    // Avoid swapping in createTickerClient — sse-client.ts listens for
    // 'tick' events while this producer emits the default 'message' event;
    // a literal swap would silently break the feed.
    es.onerror = (errEvent) => {
      // eslint-disable-next-line no-console
      console.warn('[activity-feed] sse error', errEvent);
    };
    return () => es.close();
  }, [streamUrl]);

  return (
    <ul aria-live="polite" aria-relevant="additions" className="divide-y divide-border">
      {events.length === 0 && (
        <li className="p-4 text-sm text-muted-foreground">Waiting for activity…</li>
      )}
      {events.map((ev) => (
        <li key={ev.id} className={`flex items-center gap-3 px-4 py-2 text-sm ${pulseClass(ev.kind)}`}>
          <time dateTime={ev.ts} className="font-mono text-xs text-muted-foreground tabular-nums">
            {new Date(ev.ts).toLocaleTimeString('en-US', { hour12: false })}
          </time>
          <span className="font-mono text-xs uppercase tracking-wider text-muted-foreground">{ev.kind}</span>
          <span className="flex-1">{ev.summary}</span>
          <span className="text-xs text-muted-foreground">{ev.actor}</span>
        </li>
      ))}
    </ul>
  );
}
