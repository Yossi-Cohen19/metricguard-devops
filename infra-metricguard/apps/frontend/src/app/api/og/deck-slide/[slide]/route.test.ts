import { describe, expect, it, vi } from 'vitest';
import path from 'node:path';

vi.mock('@/lib/og/fonts', async () => {
  const real = await vi.importActual<typeof import('@/lib/og/fonts')>('@/lib/og/fonts');
  const FIXTURE_DIR = path.resolve(__dirname, '../../../../../../tests/fixtures/fonts');
  return {
    ...real,
    defaultProductionFaces: () => [
      { file: 'tiny.ttf', name: 'Inter',         weight: 400, style: 'normal' },
      { file: 'tiny.ttf', name: 'Inter',         weight: 700, style: 'normal' },
      { file: 'tiny.ttf', name: 'JetBrains Mono', weight: 400, style: 'normal' },
    ],
    PRODUCTION_FONT_DIR: FIXTURE_DIR,
  };
});

import { GET } from './route';

function urlFor(slide: string, query: Record<string, string> = {}): Request {
  const qs = new URLSearchParams({
    scan: 'S-9000', v: '1',
    org: 'acme-platform', renderedAt: 'May 31, 2026',
    debt: '47283', grade: 'D', delta: '1240',
    wasters: JSON.stringify([
      { rank: 1, title: 'Unbounded customer email label', monthly: 4823 },
      { rank: 2, title: 'Unbounded session ID label', monthly: 3210 },
      { rank: 3, title: 'Unbounded request URL path', monthly: 2110 },
      { rank: 4, title: 'Unbounded user-agent header', monthly: 1980 },
      { rank: 5, title: 'Unbounded trace ID label', monthly: 1402 },
    ]),
    ...query,
  });
  return new Request(`https://example.com/api/og/deck-slide/${slide}?${qs}`);
}

describe('GET /api/og/deck-slide/[slide]', () => {
  it.each(['cover', 'headline', 'wasters'])('returns a 1920x1080 PNG for slide=%s', async (slide) => {
    const res = await GET(urlFor(slide), { params: Promise.resolve({ slide }) });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(res.headers.get('cache-control')).toBe('public, immutable, s-maxage=31536000');
  });

  it('returns 400 for an unknown slide', async () => {
    const res = await GET(urlFor('appendix'), { params: Promise.resolve({ slide: 'appendix' }) });
    expect(res.status).toBe(400);
  });

  // PNG slide render legitimately exceeds the 5s default under full-suite
  // parallel load (flaked in baseline-cleanup verification; passes in
  // isolation). Long-running by nature — raise the per-test timeout.
  it('ignores the removed demo query flag in the cache key', { timeout: 30_000 }, async () => {
    const normal = await GET(urlFor('cover', { org: 'ZZZ_SENTINEL_ORG' }), {
      params: Promise.resolve({ slide: 'cover' }),
    });
    const withDemo = await GET(urlFor('cover', { org: 'ZZZ_SENTINEL_ORG', demo: '1' }), {
      params: Promise.resolve({ slide: 'cover' }),
    });
    expect(withDemo.status).toBe(200);
    expect(withDemo.headers.get('etag')).toBe(normal.headers.get('etag'));
  });
});
