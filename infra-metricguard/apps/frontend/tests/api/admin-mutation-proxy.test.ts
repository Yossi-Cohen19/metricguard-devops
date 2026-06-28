import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// P5-ADMIN-010/011 (Batch D): the admin mutation proxy must re-gate the founder
// server-side, inject the admin headers (incl. X-Admin-Secret), reject org-id
// traversal, and pass the upstream status straight through.

const { getAdminUserId } = vi.hoisted(() => ({ getAdminUserId: vi.fn() }));
vi.mock('@/lib/admin-auth', () => ({ getAdminUserId }));

const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);

import { POST as setActivePOST } from '@/app/api/proxy/admin/orgs/[orgId]/set-active/route';
import { POST as couponsPOST } from '@/app/api/proxy/admin/coupons/route';

function req(body: object) {
  return new Request('http://localhost/x', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  getAdminUserId.mockReset();
  fetchMock.mockReset();
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe('admin mutation proxy', () => {
  it('returns 403 for a non-founder and never calls upstream', async () => {
    getAdminUserId.mockResolvedValue(null);
    const res = await setActivePOST(req({ action_id: 'a', reason: 'r', active: false }), {
      params: Promise.resolve({ orgId: 'org_1' }),
    });
    expect(res.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects a path-traversal org id with 400', async () => {
    getAdminUserId.mockResolvedValue('user_founder');
    const res = await setActivePOST(req({}), {
      params: Promise.resolve({ orgId: '..%2f..%2fsecret' }),
    });
    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('forwards to the upstream admin route with both admin headers + body', async () => {
    vi.stubEnv('ADMIN_API_SECRET', 'shh-admin-secret');
    getAdminUserId.mockResolvedValue('user_founder');
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ applied: true }), { status: 200 }));

    const res = await setActivePOST(req({ action_id: 'a1', reason: 'support ticket', active: false }), {
      params: Promise.resolve({ orgId: 'org_1' }),
    });
    expect(res.status).toBe(200);

    const [url, opts] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/api\/v1\/admin\/orgs\/org_1\/set-active$/);
    expect(opts.method).toBe('POST');
    expect(opts.headers['X-Admin-User-ID']).toBe('user_founder');
    expect(opts.headers['X-Admin-Secret']).toBe('shh-admin-secret');
    const sent = JSON.parse(opts.body);
    expect(sent.active).toBe(false);
    expect(sent.action_id).toBe('a1');
  });

  it('passes the upstream status through (e.g. coupon 409)', async () => {
    getAdminUserId.mockResolvedValue('user_founder');
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ error: 'coupon code already exists' }), { status: 409 }),
    );
    const res = await couponsPOST(req({ action_id: 'a', reason: 'r', code: 'X', credits: 3, expires_in_days: 30 }));
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error).toMatch(/already exists/);
  });
});
