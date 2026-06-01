import { describe, it, expect } from 'vitest';
import { GET } from '@/app/api/og/route';
import { OG_ROUTE_PARAMS } from '@/lib/og/route-params';

describe('GET /api/og', () => {
  it('accepts the 4 documented route params', () => {
    expect(OG_ROUTE_PARAMS).toEqual(['landing', 'pricing', 'faq', 'docs']);
  });

  for (const route of ['landing', 'pricing', 'faq', 'docs']) {
    it(`returns an image response for route=${route}`, async () => {
      const req = new Request(`https://dashboard.metricguard.io/api/og?route=${route}`);
      const res = await GET(req);
      expect(res.status).toBe(200);
      const contentType = res.headers.get('content-type') ?? '';
      expect(contentType.toLowerCase()).toContain('image/png');
    });
  }

  it('defaults to landing when no route param given', async () => {
    const req = new Request('https://dashboard.metricguard.io/api/og');
    const res = await GET(req);
    expect(res.status).toBe(200);
    expect((res.headers.get('content-type') ?? '').toLowerCase()).toContain('image/png');
  });

  it('rejects an unknown route with 400', async () => {
    const req = new Request('https://dashboard.metricguard.io/api/og?route=wat');
    const res = await GET(req);
    expect(res.status).toBe(400);
  });

  it('sets cache-control: public, s-maxage=31536000, immutable', async () => {
    const req = new Request('https://dashboard.metricguard.io/api/og?route=landing');
    const res = await GET(req);
    expect(res.headers.get('cache-control')).toBe('public, s-maxage=31536000, immutable');
  });
});
