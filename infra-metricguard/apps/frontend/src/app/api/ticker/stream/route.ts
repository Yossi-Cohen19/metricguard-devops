export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';

const TICK_MS = 2000;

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
      emit();
      interval = setInterval(emit, TICK_MS);

      const abort = () => {
        if (interval) { clearInterval(interval); interval = null; }
        try { controller.close(); } catch { /* already closed */ }
      };
      if (request.signal.aborted) { abort(); return; }
      request.signal.addEventListener('abort', abort, { once: true });
    },
    cancel() {
      if (interval) { clearInterval(interval); interval = null; }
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
