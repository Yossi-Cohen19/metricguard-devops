import { describe, it, expect, vi, beforeEach } from 'vitest';

const getOrgLicenseKey = vi.fn();
vi.mock('@/lib/api', () => ({ getOrgLicenseKey }));
const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);

import { POST } from '@/app/api/proxy/integrations/[provider]/test/route';

function req(provider: string) {
  return new Request(`http://localhost/api/proxy/integrations/${provider}/test`, { method: 'POST' });
}

beforeEach(() => {
  getOrgLicenseKey.mockReset();
  fetchMock.mockReset();
});

describe('POST /api/proxy/integrations/[provider]/test', () => {
  it('returns 401 when no license key', async () => {
    getOrgLicenseKey.mockResolvedValue(null);
    const res = await POST(req('slack'), { params: Promise.resolve({ provider: 'slack' }) });
    expect(res.status).toBe(401);
  });

  it('forwards POST to upstream with test_mode: true body + X-License-Key', async () => {
    getOrgLicenseKey.mockResolvedValue('mg_ent_xxx');
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ delivered: true }), { status: 200 }));
    const res = await POST(req('slack'), { params: Promise.resolve({ provider: 'slack' }) });
    expect(res.status).toBe(200);
    const call = fetchMock.mock.calls[0];
    expect(call[0]).toMatch(/\/api\/v1\/integrations\/slack\/test$/);
    expect(call[1].method).toBe('POST');
    const sentBody = JSON.parse(call[1].body);
    expect(sentBody.test_mode).toBe(true);
    expect(sentBody.subject_prefix).toBe('[TEST]');
    expect(call[1].headers['X-License-Key']).toBe('mg_ent_xxx');
  });

  it('rejects unknown provider with 400', async () => {
    getOrgLicenseKey.mockResolvedValue('mg_ent_xxx');
    const res = await POST(req('pagerduty'), { params: Promise.resolve({ provider: 'pagerduty' }) });
    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
