import { describe, it, expect, vi, beforeEach } from 'vitest';

const getOrgLicenseKey = vi.fn();
vi.mock('@/lib/api', () => ({ getOrgLicenseKey }));
const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);

import { GET } from '@/app/api/proxy/integrations/[provider]/last/route';

function req(provider: string) {
  return new Request(`http://localhost/api/proxy/integrations/${provider}/last`);
}

beforeEach(() => {
  getOrgLicenseKey.mockReset();
  fetchMock.mockReset();
});

describe('GET /api/proxy/integrations/[provider]/last', () => {
  it('returns 401 when no license key', async () => {
    getOrgLicenseKey.mockResolvedValue(null);
    const res = await GET(req('slack'), { params: Promise.resolve({ provider: 'slack' }) });
    expect(res.status).toBe(401);
  });

  it('forwards GET to upstream and returns last_fired_at + last_reference', async () => {
    getOrgLicenseKey.mockResolvedValue('mg_ent_xxx');
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ last_fired_at: '2026-05-31T10:00:00Z', last_reference: 'MG-1247' }), { status: 200 }),
    );
    const res = await GET(req('jira'), { params: Promise.resolve({ provider: 'jira' }) });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.last_fired_at).toBe('2026-05-31T10:00:00Z');
    expect(body.last_reference).toBe('MG-1247');
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/api\/v1\/integrations\/jira\/last$/);
  });

  it('returns 200 with null body when upstream returns 404 (never fired yet)', async () => {
    getOrgLicenseKey.mockResolvedValue('mg_ent_xxx');
    fetchMock.mockResolvedValue(new Response('Not Found', { status: 404 }));
    const res = await GET(req('slack'), { params: Promise.resolve({ provider: 'slack' }) });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.last_fired_at).toBeNull();
  });
});
