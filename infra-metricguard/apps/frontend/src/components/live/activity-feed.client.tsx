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
    // Plan 4 Phase 3 C-6 / Task 7.5 — SSE feature gate.
    //
    // Spec 2 §1 explicitly defers SSE to post-v1. Keep this island compiled
    // (Overview still wants the live shimmer when the backend ships) but
    // hard-gate the EventSource open + silence reconnect noise so the v1
    // user-facing console stays clean.
    //
    // Pre-fix the EventSource opened unconditionally on every mount of
    // <Overview/>; Next 15's router cache keeps the Overview client island
    // alive across `/findings` / `/policies` / `/teams` navigations, and
    // the EventSource kept reconnecting against an undeployed backend —
    // spamming `[activity-feed] sse error Event` on every dashboard page.
    if (process.env.NEXT_PUBLIC_ENABLE_SSE !== '1') return;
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
    // Silent fail by design — EventSource auto-reconnects; surfacing the
    // intermediate error states floods the console for users who navigate
    // between dashboard pages while the backend SSE endpoint is down.
    es.onerror = () => { /* silent */ };
    return () => es.close();
  }, [streamUrl]);

  return (
    <ul aria-live="polite" aria-relevant="additions" className="divide-y divide-border">
      {events.length === 0 && (
        <li className="p-4 text-sm text-muted-foreground">
          Evidence stream quiet. New uploads, fixes, and policy events will appear here.
        </li>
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
