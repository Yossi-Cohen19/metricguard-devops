import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@clerk/nextjs/server', () => ({ auth: vi.fn(async () => ({ orgId: 'org_1', userId: 'u' })) }));
const createShareLink = vi.fn(async () => ({ token: 'tok_abc', expiresAt: Date.now() + 30 * 24 * 3600 * 1000 }));
const resolveShareLink = vi.fn(async (t: string) =>
  t === 'tok_revoked' ? null :
  t === 'tok_expired' ? { kind: 'card', payloadUrl: '/api/og/share-card/square', expiresAt: Date.now() - 1000, revoked: false } :
  { kind: 'card', payloadUrl: '/api/og/share-card/square', expiresAt: Date.now() + 60_000, revoked: false }
);
vi.mock('@/lib/canva/share-links', () => ({ createShareLink, resolveShareLink, SHARE_LINK_TTL_MS: 30 * 24 * 3600 * 1000 }));
beforeEach(() => { createShareLink.mockClear(); resolveShareLink.mockClear(); });

describe('share-link routes', () => {
  it('POST /api/canva/share-link returns tokenized URL with 30d TTL', async () => {
    const { POST } = await import('@/app/api/canva/share-link/route');
    const res = await POST(new Request('https://dashboard.metricguard.io/api/canva/share-link', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'card', size: 'square', findingId: 'F1' }),
    }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.url).toBe('https://dashboard.metricguard.io/api/share/tok_abc');
    expect(body.ttl_days).toBe(30);
  });

  it('GET /api/share/[token] sets X-Robots-Tag: noindex and streams PNG', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([0x89, 0x50]).buffer, { status: 200, headers: { 'content-type': 'image/png' } })));
    const { GET } = await import('@/app/api/share/[token]/route');
    const res = await GET(new Request('https://dashboard.metricguard.io/api/share/tok_abc'), { params: Promise.resolve({ token: 'tok_abc' }) });
    expect(res.status).toBe(200);
    expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(res.headers.get('content-type')).toBe('image/png');
  });

  it('GET /api/share/[token] returns 410 for revoked', async () => {
    const { GET } = await import('@/app/api/share/[token]/route');
    const res = await GET(new Request('https://x/api/share/tok_revoked'), { params: Promise.resolve({ token: 'tok_revoked' }) });
    expect(res.status).toBe(410);
  });

  it('GET /api/share/[token] returns 410 for expired', async () => {
    const { GET } = await import('@/app/api/share/[token]/route');
    const res = await GET(new Request('https://x/api/share/tok_expired'), { params: Promise.resolve({ token: 'tok_expired' }) });
    expect(res.status).toBe(410);
  });
});
