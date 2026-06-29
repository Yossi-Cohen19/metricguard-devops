import { describe, it, expect, vi, beforeEach } from 'vitest';

const { safeAuth, getOrgLicenseKey } = vi.hoisted(() => ({
  safeAuth: vi.fn(),
  getOrgLicenseKey: vi.fn(),
}));
// The route resolves getOrgLicenseKey from `@/lib/api-server` (it is defined
// there — api-server.ts:68 — after the server-only helpers were split out of
// `@/lib/api`). Mocking `@/lib/api` here was stale: it never intercepted the
// route's dynamic `import('@/lib/api-server')`, so the real helper ran (no
// Clerk session in the test → null) and the happy-path case 401'd. Mock the
// module the route actually imports.
vi.mock('@/lib/auth-helper', () => ({ safeAuth }));
vi.mock('@/lib/api-server', () => ({ getOrgLicenseKey }));
const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);
vi.stubEnv('MG_INTERNAL_PROVISION_TOKEN', 'internal-test-token');

import { POST } from '@/app/api/proxy/integrations/[provider]/test/route';

function req(provider: string) {
  return new Request(`http://localhost/api/proxy/integrations/${provider}/test`, { method: 'POST' });
}

beforeEach(() => {
  safeAuth.mockReset();
  getOrgLicenseKey.mockReset();
  fetchMock.mockReset();
});

describe('POST /api/proxy/integrations/[provider]/test', () => {
  it('returns 403 before attaching a license key when caller cannot manage settings', async () => {
    safeAuth.mockResolvedValue({ orgRole: 'org:viewer', orgId: 'org_x' });

    const res = await POST(req('slack'), { params: Promise.resolve({ provider: 'slack' }) });

    expect(res.status).toBe(403);
    expect(getOrgLicenseKey).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns 401 when no license key', async () => {
    safeAuth.mockResolvedValue({ orgRole: 'org:admin', orgId: 'org_x' });
    getOrgLicenseKey.mockResolvedValue(null);
    const res = await POST(req('slack'), { params: Promise.resolve({ provider: 'slack' }) });
    expect(res.status).toBe(401);
  });

  it('forwards POST to upstream with test_mode: true body + X-License-Key', async () => {
    safeAuth.mockResolvedValue({ orgRole: 'org:admin', orgId: 'org_x' });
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
    expect(call[1].headers['X-Internal-Provision-Token']).toBe('internal-test-token');
  });

  it('rejects unknown provider with 400', async () => {
    safeAuth.mockResolvedValue({ orgRole: 'org:admin', orgId: 'org_x' });
    getOrgLicenseKey.mockResolvedValue('mg_ent_xxx');
    const res = await POST(req('pagerduty'), { params: Promise.resolve({ provider: 'pagerduty' }) });
    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
