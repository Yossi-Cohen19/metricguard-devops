import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@clerk/nextjs/server', () => ({
  auth: vi.fn(async () => ({ orgId: 'org_1', userId: 'user_1' })),
}));
vi.mock('@/lib/canva/client', () => ({
  exchangeCodeForToken: vi.fn(async () => ({
    access_token: 'at_x', refresh_token: 'rt_x', expires_in: 14400, token_type: 'Bearer',
  })),
}));
const saveToken = vi.fn(async () => {});
vi.mock('@/lib/canva/token-store', () => ({ saveToken }));

beforeEach(() => {
  process.env.CANVA_CLIENT_ID = 'OC-AZ';
  process.env.CANVA_CLIENT_SECRET = 'secret';
  process.env.CANVA_REDIRECT_URI = 'https://x/cb';
  process.env.CANVA_TOKEN_ENC_KEY = 'a'.repeat(64);
  saveToken.mockClear();
});

function reqWithCookies(url: string, cookies: Record<string, string>): Request {
  const cookieHeader = Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; ');
  return new Request(url, { headers: { cookie: cookieHeader } });
}

describe('GET /api/canva/oauth/callback', () => {
  it('exchanges code, persists encrypted token, redirects to /settings?canva=connected', async () => {
    const { GET } = await import('@/app/api/canva/oauth/callback/route');
    const res = await GET(reqWithCookies(
      'https://x/cb?code=c_1&state=s_1',
      { mg_canva_state: 's_1', mg_canva_verifier: 'v_1', mg_canva_org: 'org_1' },
    ));
    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toBe('/settings?canva=connected');
    expect(saveToken).toHaveBeenCalledWith(expect.objectContaining({
      orgId: 'org_1', accessToken: 'at_x', refreshToken: 'rt_x',
    }));
  });

  it('rejects state mismatch with 400', async () => {
    const { GET } = await import('@/app/api/canva/oauth/callback/route');
    const res = await GET(reqWithCookies(
      'https://x/cb?code=c_1&state=WRONG',
      { mg_canva_state: 's_1', mg_canva_verifier: 'v_1', mg_canva_org: 'org_1' },
    ));
    expect(res.status).toBe(400);
  });
});
