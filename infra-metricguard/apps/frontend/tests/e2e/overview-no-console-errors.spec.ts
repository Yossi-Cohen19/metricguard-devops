// Plan 4 Phase 2 Task 6.16 — closes GAP 10 (SSE error on empty-state).
//
// /overview wires two EventSource clients (LiveTicker + LiveActivityFeed)
// against /api/ticker/stream and /api/activity/stream. Before Task 6.16
// those routes had no comment-frame heartbeat, so proxies / browser
// timeouts would close idle connections and the EventSource would surface
// "EventSource failed" or "SSE network error" in console under empty-state
// (no data yet, sparse ticks). With heartbeats armed every 15s, the
// connection stays open through the empty-state and no console errors
// containing 'sse' / 'EventSource' should appear over a 10s observation.

import { test, expect } from '@playwright/test';

test('overview empty-state does not emit SSE/EventSource console errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error' && /sse|EventSource/i.test(msg.text())) {
      errors.push(msg.text());
    }
  });
  await page.goto('/overview');
  await page.waitForTimeout(10_000);
  expect(errors).toEqual([]);
});
