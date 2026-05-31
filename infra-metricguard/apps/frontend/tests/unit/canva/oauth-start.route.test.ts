import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('@clerk/nextjs/server', () => ({
  auth: vi.fn(async () => ({ orgId: 'org_1', userId: 'user_1' })),
}));

beforeEach(() => {
  process.env.CANVA_CLIENT_ID = 'OC-AZ';
  process.env.CANVA_REDIRECT_URI = 'https://dashboard.metricguard.io/api/canva/oauth/callback';
});

describe('GET /api/canva/oauth/start', () => {
  it('redirects to Canva authorize URL and sets state+verifier cookies', async () => {
    const { GET } = await import('@/app/api/canva/oauth/start/route');
    const res = await GET(new Request('https://dashboard.metricguard.io/api/canva/oauth/start'));
    expect(res.status).toBe(307);
    const loc = res.headers.get('location')!;
    expect(loc).toMatch(/^https:\/\/www\.canva\.com\/api\/oauth\/authorize\?/);
    expect(loc).toContain('code_challenge_method=S256');
    expect(loc).toContain('client_id=OC-AZ');
    const cookies = res.headers.getSetCookie?.() ?? [res.headers.get('set-cookie') || ''];
    const joined = cookies.join(' ');
    expect(joined).toMatch(/mg_canva_state=/);
    expect(joined).toMatch(/mg_canva_verifier=/);
    expect(joined).toMatch(/HttpOnly/);
    expect(joined).toMatch(/SameSite=Lax/);
    expect(joined).toMatch(/Secure/);
  });

  it('returns 401 when no orgId in session', async () => {
    const mod = await import('@clerk/nextjs/server');
    (mod.auth as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ orgId: null, userId: 'u' });
    const { GET } = await import('@/app/api/canva/oauth/start/route');
    const res = await GET(new Request('https://dashboard.metricguard.io/api/canva/oauth/start'));
    expect(res.status).toBe(401);
  });
});
