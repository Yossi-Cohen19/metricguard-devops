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

function urlFor(variant: string, query: Record<string, string> = {}): Request {
  const qs = new URLSearchParams({
    finding: 'F-001', scan: 'S-9000', v: '1',
    rule: 'MG-GO-067', idx: '3', total: '47',
    cost: '4823.50',
    snippet: 'metric.WithLabelValues(ZZZ_SENTINEL_ID)',
    danger: 'ZZZ_SENTINEL_ID',
    repo: 'ZZZ_SENTINEL_REPO', file: 'pkg/billing/handler.go', line: '142',
    ...query,
  });
  return new Request(`https://example.com/api/og/share-card/${variant}?${qs}`);
}

describe('GET /api/og/share-card/[variant]', () => {
  it('returns a PNG with immutable Cache-Control for variant=square', async () => {
    const res = await GET(urlFor('square'), { params: Promise.resolve({ variant: 'square' }) });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(res.headers.get('cache-control')).toBe('public, immutable, s-maxage=31536000');
  });

  it('returns 400 for an unknown variant', async () => {
    const res = await GET(urlFor('billboard'), { params: Promise.resolve({ variant: 'billboard' }) });
    expect(res.status).toBe(400);
  });

  it('demo=1 anonymizes — no sentinel value appears in the rendered PNG byte stream', async () => {
    const res = await GET(urlFor('square', { demo: '1' }), { params: Promise.resolve({ variant: 'square' }) });
    expect(res.status).toBe(200);
    const buf = Buffer.from(await res.arrayBuffer());
    expect(buf.includes(Buffer.from('ZZZ_SENTINEL_REPO'))).toBe(false);
    expect(buf.includes(Buffer.from('ZZZ_SENTINEL_ID'))).toBe(false);
  });

  it('ETag cache key combines finding + scan + version', async () => {
    const a = await GET(urlFor('square', { finding: 'F-1', scan: 'S-1', v: '1' }), { params: Promise.resolve({ variant: 'square' }) });
    const b = await GET(urlFor('square', { finding: 'F-1', scan: 'S-1', v: '2' }), { params: Promise.resolve({ variant: 'square' }) });
    expect(a.headers.get('etag')).not.toBe(b.headers.get('etag'));
  });
});
