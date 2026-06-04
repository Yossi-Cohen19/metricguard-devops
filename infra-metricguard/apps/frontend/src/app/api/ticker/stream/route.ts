export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';

const TICK_MS = 2000;

// Plan 4 Phase 2 Task 6.16 — periodic comment-frame heartbeat keeps the SSE
// connection alive across proxies even when data ticks are sparse or the
// data path throws. Test override via MG_SSE_HEARTBEAT_MS.
const HEARTBEAT_MS = (() => {
  const raw = Number.parseInt(process.env.MG_SSE_HEARTBEAT_MS ?? '', 10);
  return Number.isFinite(raw) && raw > 0 ? raw : 15_000;
})();
const HEARTBEAT_FRAME = new TextEncoder().encode(':\n\n');

type TickPayload = { atRiskDollars: number; timestamp: number };

function computeAtRiskDollars(): number {
  const base = 12_500;
  const drift = Math.sin(Date.now() / 30_000) * 250;
  return Math.round((base + drift) * 100) / 100;
}

function encodeEvent(id: number, payload: TickPayload): Uint8Array {
  const frame = `id: ${id}\nevent: tick\ndata: ${JSON.stringify(payload)}\n\n`;
  return new TextEncoder().encode(frame);
}

export async function GET(request: Request): Promise<Response> {
  const lastEventIdHeader = request.headers.get('last-event-id');
  const startId = Number.parseInt(lastEventIdHeader ?? '0', 10);
  let nextId = Number.isFinite(startId) && startId >= 0 ? startId + 1 : 1;

  let interval: ReturnType<typeof setInterval> | null = null;
  let heartbeat: ReturnType<typeof setInterval> | null = null;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const emit = () => {
        try {
          controller.enqueue(encodeEvent(nextId, { atRiskDollars: computeAtRiskDollars(), timestamp: Date.now() }));
          nextId += 1;
        } catch {
          // Controller already closed (client gone).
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
        if (interval) { clearInterval(interval); interval = null; }
        if (heartbeat) { clearInterval(heartbeat); heartbeat = null; }
        try { controller.close(); } catch { /* already closed */ }
      };
      if (request.signal.aborted) { abort(); return; }
      request.signal.addEventListener('abort', abort, { once: true });
    },
    cancel() {
      if (interval) { clearInterval(interval); interval = null; }
      if (heartbeat) { clearInterval(heartbeat); heartbeat = null; }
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
