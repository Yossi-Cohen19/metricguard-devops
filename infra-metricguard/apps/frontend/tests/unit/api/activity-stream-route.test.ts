// Audit batch rank=15 — unit test for /api/activity/stream Route Handler.
// Asserts the route emits an unnamed SSE frame whose JSON payload matches
// the ActivityEvent shape the Live Activity card consumes.

import { describe, expect, it } from 'vitest';
import { GET } from '@/app/api/activity/stream/route';

function readFirstFrame(text: string): { headerBlock: string; jsonBody: string } {
  // SSE frame separator is a blank line (\n\n).
  const idx = text.indexOf('\n\n');
  if (idx === -1) {
    throw new Error(`no SSE frame found in: ${text.slice(0, 200)}`);
  }
  const headerBlock = text.slice(0, idx);
  const lines = headerBlock.split('\n');
  const dataLine = lines.find((l) => l.startsWith('data:'));
  if (!dataLine) {
    throw new Error(`no data: line in frame: ${headerBlock}`);
  }
  return { headerBlock, jsonBody: dataLine.replace(/^data:\s?/, '') };
}

describe('/api/activity/stream route', () => {
  it('emits an unnamed SSE frame with an ActivityEvent payload', async () => {
    const req = new Request('http://localhost/api/activity/stream');
    const res = await GET(req);

    expect(res.headers.get('content-type')).toBe('text/event-stream; charset=utf-8');
    expect(res.headers.get('cache-control')).toContain('no-cache');

    const reader = res.body!.getReader();
    const { value } = await reader.read();
    const text = new TextDecoder().decode(value!);
    await reader.cancel().catch(() => {});

    const { headerBlock, jsonBody } = readFirstFrame(text);
    // Unnamed event — no `event: tick` line; the ActivityFeed onmessage
    // contract only fires for default `message` events.
    expect(headerBlock).not.toMatch(/^event:/m);

    const ev = JSON.parse(jsonBody);
    expect(ev).toMatchObject({
      id: expect.any(String),
      ts: expect.any(String),
      kind: expect.stringMatching(/^(finding\.new|finding\.resolved|scan\.completed|policy\.violation)$/),
      actor: expect.any(String),
      summary: expect.any(String),
    });
    expect(new Date(ev.ts).toString()).not.toBe('Invalid Date');
  });
});
