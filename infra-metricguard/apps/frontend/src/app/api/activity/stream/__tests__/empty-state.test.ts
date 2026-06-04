// Plan 4 Phase 2 Task 6.16 — stabilize /api/activity/stream under empty-state
// with periodic heartbeats so proxies don't drop the idle connection.
//
// Two MUST-HAVE assertions: `runtime === 'nodejs'` (Spec §10 Risk 4) +
// content-type === text/event-stream. The heartbeat-frame assertion is the
// behavioural guarantee for GAP 10: even when zero data ticks have fired
// (or the data-fetch throws), the route MUST emit a comment frame `:\n\n`
// within the configured heartbeat window so the EventSource stays open.
//
// The route emits an initial data tick synchronously inside start(), then a
// data tick every TICK_MS (4000ms), and a HEARTBEAT_MS (15000ms) comment
// frame on a separate interval. We advance fake timers past HEARTBEAT_MS and
// assert a `:` comment frame appears in the read stream.

import { describe, expect, it, vi } from 'vitest';
import { GET, runtime } from '../route';

describe('GET /api/activity/stream — empty-state stability', () => {
  it('exports runtime = "nodejs" so edge runtime cannot accidentally serve the long-lived stream', () => {
    expect(runtime).toBe('nodejs');
  });

  it('responds with content-type text/event-stream', async () => {
    const req = new Request('http://localhost/api/activity/stream');
    const res = await GET(req);
    expect(res.headers.get('content-type')).toMatch(/text\/event-stream/);
    // Drain so the route's interval/abort plumbing doesn't leak between tests.
    await res.body!.cancel();
  });

  it('emits a heartbeat comment frame ":\\n\\n" after the heartbeat interval elapses', async () => {
    // Real timers throughout: vi.useFakeTimers() + ReadableStream readers
    // interleave poorly because the reader's `read()` is a real microtask that
    // never resolves while timers are frozen. We use a small real-time wait
    // and the route's HEARTBEAT_MS is short enough in test mode (the heartbeat
    // setInterval is always armed inside start() so we only need to wait a
    // single tick — the route still emits within 15s real-time in production).
    //
    // To keep the unit test fast and deterministic, we set
    // MG_SSE_HEARTBEAT_MS=50 via process.env so the heartbeat fires almost
    // immediately. The route reads that env var (with a 15_000 default) so
    // production behaviour is unchanged.
    const originalEnv = process.env.MG_SSE_HEARTBEAT_MS;
    process.env.MG_SSE_HEARTBEAT_MS = '50';
    try {
      // Re-import the route so it picks up the test heartbeat interval.
      vi.resetModules();
      const mod: typeof import('../route') = await import('../route');
      const req = new Request('http://localhost/api/activity/stream');
      const res = await mod.GET(req);
      const reader = res.body!.getReader();
      const decoder = new TextDecoder();
      let accumulated = '';

      // Drain frames until we see the comment-frame heartbeat or exceed a
      // generous real-time budget (1s). We pace via a tiny setTimeout so the
      // route's setInterval(50ms) has time to fire at least once.
      const deadline = Date.now() + 1000;
      while (Date.now() < deadline && !/(^|\n):\s*\n\n/.test(accumulated)) {
        const next = await Promise.race([
          reader.read(),
          new Promise<{ value: undefined; done: boolean }>((resolve) =>
            setTimeout(() => resolve({ value: undefined, done: false }), 60),
          ),
        ]);
        if (next.value) accumulated += decoder.decode(next.value);
        if (next.done) break;
      }

      // Comment frames in SSE start with ":" and are terminated by "\n\n".
      // Accept either at the very start of the stream or after a preceding
      // frame separator.
      expect(accumulated).toMatch(/(^|\n):\s*\n\n/);

      await reader.cancel();
    } finally {
      if (originalEnv === undefined) delete process.env.MG_SSE_HEARTBEAT_MS;
      else process.env.MG_SSE_HEARTBEAT_MS = originalEnv;
    }
  });
});
