export type TickerEvent = {
  atRiskDollars: number;
  timestamp: number;
  eventId: string;
};

export type TickerClient = {
  start(): void;
  stop(): void;
  getLastBackoffMs(): number;
};

export type TickerClientOptions = {
  url: string;
  onTick: (event: TickerEvent) => void;
  onError?: (event: Event) => void;
};

const BACKOFF_LADDER_MS = [1000, 2000, 4000, 8000, 16000, 30000] as const;

export function createTickerClient(opts: TickerClientOptions): TickerClient {
  let source: EventSource | null = null;
  let lastEventId: string | null = null;
  let backoffIndex = 0;
  let lastBackoffMs = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;

  function buildUrl(): string {
    if (!lastEventId) return opts.url;
    const sep = opts.url.includes('?') ? '&' : '?';
    return `${opts.url}${sep}lastEventId=${encodeURIComponent(lastEventId)}`;
  }

  function connect() {
    if (stopped) return;
    if (typeof EventSource === 'undefined') return;
    source = new EventSource(buildUrl());
    source.addEventListener('tick', (raw) => {
      const ev = raw as MessageEvent;
      try {
        const parsed = JSON.parse(ev.data) as { atRiskDollars: number; timestamp: number };
        lastEventId = ev.lastEventId || lastEventId;
        backoffIndex = 0;
        opts.onTick({ atRiskDollars: parsed.atRiskDollars, timestamp: parsed.timestamp, eventId: ev.lastEventId });
      } catch {
        // Ignore malformed.
      }
    });
    source.onerror = (ev) => {
      opts.onError?.(ev);
      if (source) { source.close(); source = null; }
      if (stopped) return;
      const delay = BACKOFF_LADDER_MS[Math.min(backoffIndex, BACKOFF_LADDER_MS.length - 1)];
      lastBackoffMs = delay;
      backoffIndex += 1;
      reconnectTimer = setTimeout(connect, delay);
    };
  }

  return {
    start() { stopped = false; connect(); },
    stop() {
      stopped = true;
      if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
      if (source) { source.close(); source = null; }
    },
    getLastBackoffMs() { return lastBackoffMs; },
  };
}
