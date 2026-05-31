import { describe, it, expect, vi, beforeEach } from 'vitest';

interface StoredTok { orgId: string; accessToken: string; refreshToken: string; expiresAt: number }
interface RLResult { used: number; cap: number; alerted: boolean; blocked?: boolean }

vi.mock('@clerk/nextjs/server', () => ({ auth: vi.fn(async () => ({ orgId: 'org_1', userId: 'u' })) }));
const loadToken = vi.fn(async (_orgId: string): Promise<StoredTok | null> => ({
  orgId: 'org_1', accessToken: 'at_x', refreshToken: 'rt_x', expiresAt: Date.now() + 60_000,
}));
vi.mock('@/lib/canva/token-store', () => ({ loadToken }));
const uploadAsset = vi.fn(async () => ({ id: 'Msd_seed' }));
const createDesign = vi.fn(async () => ({ id: 'DAF_x', edit_url: 'https://www.canva.com/design/DAF_x/edit' }));
vi.mock('@/lib/canva/client', () => ({ uploadAsset, createDesign }));
const recordExport = vi.fn(async (_orgId: string): Promise<RLResult> => ({ used: 100, cap: 5000, alerted: false }));
vi.mock('@/lib/canva/rate-limit', () => ({ recordExport }));
const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockResolvedValue(new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47]).buffer, {
    status: 200, headers: { 'content-type': 'image/png' },
  }));
  uploadAsset.mockClear(); createDesign.mockClear(); recordExport.mockClear(); loadToken.mockClear();
});

describe('POST /api/canva/share', () => {
  it('seeds OG PNG, uploads asset, creates element-composed design, returns edit_url', async () => {
    const { POST } = await import('@/app/api/canva/share/route');
    const res = await POST(new Request('https://x/api/canva/share', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        kind: 'card',
        size: 'square',
        finding: { ruleId: 'MG-PY-001', title: 't', monthlySavings: 4283, rank: 1, totalCount: 47, snippet: 's', dangerousVar: 'x', demoMode: false },
      }),
    }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.edit_url).toBe('https://www.canva.com/design/DAF_x/edit');
    expect(uploadAsset).toHaveBeenCalled();
    expect(createDesign).toHaveBeenCalled();
    expect(recordExport).toHaveBeenCalledWith('org_1');
  });

  it('returns 402 when org has no Canva token', async () => {
    loadToken.mockResolvedValueOnce(null);
    const { POST } = await import('@/app/api/canva/share/route');
    const res = await POST(new Request('https://x/api/canva/share', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'card', size: 'square', finding: { ruleId: 'r', title: 't', monthlySavings: 1, rank: 1, totalCount: 1, snippet: '', dangerousVar: '', demoMode: false } }),
    }));
    expect(res.status).toBe(402);
    expect((await res.json()).error).toMatch(/canva not connected/i);
  });

  it('returns 429 when rate-limit at cap', async () => {
    recordExport.mockResolvedValueOnce({ used: 5000, cap: 5000, alerted: true, blocked: true });
    const { POST } = await import('@/app/api/canva/share/route');
    const res = await POST(new Request('https://x/api/canva/share', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'card', size: 'square', finding: { ruleId: 'r', title: 't', monthlySavings: 1, rank: 1, totalCount: 1, snippet: '', dangerousVar: '', demoMode: false } }),
    }));
    expect(res.status).toBe(429);
  });
});
