import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// P5-ADMIN-001 (pre-launch Phase 5): the admin Raw SARIF proxy re-checks the
// founder gate server-side, rejects path traversal, and forwards BOTH the
// X-Admin-User-ID and the X-Admin-Secret to the Go API so a non-founder (or
// a direct browser link without the proxy) can never reach the upstream
// admin route. Previously untested.

const { getAdminUserId } = vi.hoisted(() => ({ getAdminUserId: vi.fn() }));
vi.mock('@/lib/admin-auth', () => ({ getAdminUserId }));

const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);

import { GET } from '@/app/api/proxy/admin/reports/[id]/raw/route';

function call(id: string) {
  const req = new Request(`http://localhost/api/proxy/admin/reports/${id}/raw`);
  return GET(req, { params: Promise.resolve({ id }) });
}

beforeEach(() => {
  getAdminUserId.mockReset();
  fetchMock.mockReset();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('GET /api/proxy/admin/reports/[id]/raw', () => {
  it('returns 403 for a non-founder (getAdminUserId null) and never calls upstream', async () => {
    getAdminUserId.mockResolvedValue(null);
    const res = await call('rep_123');
    expect(res.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns 400 on a path-traversal report id', async () => {
    getAdminUserId.mockResolvedValue('user_founder');
    const res = await call('..%2f..%2fsecret');
    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('forwards X-Admin-User-ID AND X-Admin-Secret to the upstream admin route', async () => {
    getAdminUserId.mockResolvedValue('user_founder');
    vi.stubEnv('ADMIN_API_SECRET', 'shh-admin-secret');
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ runs: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );

    const res = await call('rep_123');
    expect(res.status).toBe(200);

    const callArgs = fetchMock.mock.calls[0];
    expect(callArgs[0]).toMatch(/\/api\/v1\/admin\/reports\/rep_123\/raw$/);
    expect(callArgs[1].headers['X-Admin-User-ID']).toBe('user_founder');
    expect(callArgs[1].headers['X-Admin-Secret']).toBe('shh-admin-secret');
  });

  it('omits X-Admin-Secret when ADMIN_API_SECRET is unset (upstream then 403s)', async () => {
    getAdminUserId.mockResolvedValue('user_founder');
    vi.stubEnv('ADMIN_API_SECRET', '');
    fetchMock.mockResolvedValue(new Response('{}', { status: 200 }));

    await call('rep_123');
    const callArgs = fetchMock.mock.calls[0];
    expect(callArgs[1].headers['X-Admin-User-ID']).toBe('user_founder');
    expect(callArgs[1].headers['X-Admin-Secret']).toBeUndefined();
  });
});
