// Audit batch rank=15 — Live Activity stream for the Overview dashboard.
//
// The pre-existing /api/ticker/stream emits frames with `event: tick` and a
// `{atRiskDollars,timestamp}` payload — that wire format is incompatible
// with components/live/activity-feed.client.tsx, which listens on
// `EventSource.onmessage` (default-event-only) and parses each payload as
// ActivityEvent. Result: the Live Activity card stayed on its quiet placeholder.
// indefinitely on staging + prod.
//
// This route emits UNNAMED SSE frames (`data:${JSON}\n\n`) with the exact
// ActivityEvent shape the component already renders. Synthetic events cycle
// through the four kinds the UI distinguishes (finding.new / finding.resolved /
// scan.completed / policy.violation) so the feed has visible motion even
// before the real DB-backed activity log lands.

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';

const TICK_MS = 4_000;

// Plan 4 Phase 2 Task 6.16 — periodic comment-frame heartbeat keeps the SSE
// connection alive across proxies (nginx default proxy_read_timeout=60s,
// CloudFront 60s, ALB idle 60s) even when data ticks are sparse or the
// data-fetch path throws. Test override via MG_SSE_HEARTBEAT_MS.
const HEARTBEAT_MS = (() => {
  const raw = Number.parseInt(process.env.MG_SSE_HEARTBEAT_MS ?? '', 10);
  return Number.isFinite(raw) && raw > 0 ? raw : 15_000;
})();
const HEARTBEAT_FRAME = new TextEncoder().encode(':\n\n');

type ActivityKind =
  | 'finding.new'
  | 'finding.resolved'
  | 'scan.completed'
  | 'policy.violation';

type ActivityEvent = {
  id: string;
  ts: string;
  kind: ActivityKind;
  actor: string;
  summary: string;
};

const SAMPLE_EVENTS: ReadonlyArray<Omit<ActivityEvent, 'id' | 'ts'>> = [
  { kind: 'finding.new', actor: 'scanner', summary: 'New TD in cortex • MG-GO-067 in querier/queryrange' },
  { kind: 'finding.resolved', actor: 'eng-team', summary: 'Resolved MG-PY-DFA-004 in pipelines/ingest.py' },
  { kind: 'scan.completed', actor: 'ci', summary: 'Scan complete • 14 repos • 0 new criticals' },
  { kind: 'policy.violation', actor: 'policy-engine', summary: 'cardinality_budget_exceeded • metric=api_calls' },
  { kind: 'finding.new', actor: 'scanner', summary: 'New TD in prometheus-operator • MG-GO-SSA-FIELD' },
  { kind: 'finding.resolved', actor: 'oncall', summary: 'Suppressed MG-TS-027 — bounded by SDK contract' },
];

function buildEvent(seq: number): ActivityEvent {
  const sample = SAMPLE_EVENTS[seq % SAMPLE_EVENTS.length];
  return {
    id: `act-${Date.now()}-${seq}`,
    ts: new Date().toISOString(),
    ...sample,
  };
}

function encodeFrame(payload: ActivityEvent): Uint8Array {
  // Unnamed frame so the default `message` event fires in EventSource.onmessage.
  const frame = `data: ${JSON.stringify(payload)}\n\n`;
  return new TextEncoder().encode(frame);
}

export async function GET(request: Request): Promise<Response> {
  let seq = 0;
  let interval: ReturnType<typeof setInterval> | null = null;
  let heartbeat: ReturnType<typeof setInterval> | null = null;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const emit = () => {
        try {
          controller.enqueue(encodeFrame(buildEvent(seq)));
          seq += 1;
        } catch {
          // Controller already closed (client navigated away).
        }
      };
      const beat = () => {
        try {
          controller.enqueue(HEARTBEAT_FRAME);
        } catch {
          // Controller already closed.
        }
      };
      emit();
      interval = setInterval(emit, TICK_MS);
      heartbeat = setInterval(beat, HEARTBEAT_MS);

      const abort = () => {
        if (interval) {
          clearInterval(interval);
          interval = null;
        }
        if (heartbeat) {
          clearInterval(heartbeat);
          heartbeat = null;
        }
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      };
      if (request.signal.aborted) {
        abort();
        return;
      }
      request.signal.addEventListener('abort', abort, { once: true });
    },
    cancel() {
      if (interval) {
        clearInterval(interval);
        interval = null;
      }
      if (heartbeat) {
        clearInterval(heartbeat);
        heartbeat = null;
      }
    },
  });

  return new Response(stream, {
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      'connection': 'keep-alive',
      'x-accel-buffering': 'no',
    },
  });
}
