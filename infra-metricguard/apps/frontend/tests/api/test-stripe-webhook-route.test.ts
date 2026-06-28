import { describe, it, expect, vi, beforeEach } from 'vitest';

// Plan 4 Phase 3 Inc 13 Task 13.8 — admin-gated proxy that triggers a
// Stripe test webhook against the upstream Go API. The upstream handler
// itself lives in a parallel SaaS session (cross-session boundary rule
// from the handover) — when it isn't shipped yet, the route degrades to
// "stripe_unreachable" with a 502 so the SettingsHealthStrip can show the
// Sentry alert + admin hint.

// vi.hoisted runs BEFORE the vi.mock() factories below (vi hoists mocks
// above imports). Defining the mock functions inside hoisted lets the
// factories close over real fn refs without TDZ errors.
const { safeAuth, getOrgLicenseKey, getAdminUserId } = vi.hoisted(() => ({
  safeAuth: vi.fn(),
  getOrgLicenseKey: vi.fn(),
  getAdminUserId: vi.fn(),
}));
vi.mock('@/lib/auth-helper', () => ({ safeAuth }));
vi.mock('@/lib/api-server', () => ({ getOrgLicenseKey }));
vi.mock('@/lib/admin-auth', () => ({ getAdminUserId }));

const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);

import { POST } from '@/app/api/proxy/admin/test-stripe-webhook/route';

beforeEach(() => {
  safeAuth.mockReset();
  getOrgLicenseKey.mockReset();
  getAdminUserId.mockReset();
  fetchMock.mockReset();
  // Default-happy: every test that doesn't override gets an admin user id
  // (so the new X-Admin-User-ID precondition added in cb798b5c4 doesn't
  // unconditionally 403 the existing test cases).
  getAdminUserId.mockResolvedValue('user_admin_1');
});

describe('POST /api/proxy/admin/test-stripe-webhook (Inc 13 Task 13.8)', () => {
  it('returns 403 when caller lacks settings:manage', async () => {
    safeAuth.mockResolvedValue({ orgRole: 'org:viewer', orgId: 'org_x' });
    const res = await POST();
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error).toBe('forbidden');
  });

  it('returns 401 when caller is admin but org has no license key', async () => {
    safeAuth.mockResolvedValue({ orgRole: 'org:admin', orgId: 'org_x' });
    getOrgLicenseKey.mockResolvedValue(null);
    const res = await POST();
    expect(res.status).toBe(401);
  });

  // Pin the X-Admin-User-ID precondition added in cb798b5c4 (closes 13.8
  // backend integration — backend AdminGuard requires the header).
  it('returns 403 when caller has settings:manage + license key but ADMIN_USER_ID env is unset', async () => {
    safeAuth.mockResolvedValue({ orgRole: 'org:admin', orgId: 'org_x' });
    getOrgLicenseKey.mockResolvedValue('mg_ent_xxx');
    getAdminUserId.mockResolvedValue(null);
    const res = await POST();
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error).toBe('forbidden');
  });

  it('returns 502 stripe_unreachable when the upstream fetch network-fails', async () => {
    safeAuth.mockResolvedValue({ orgRole: 'org:admin', orgId: 'org_x' });
    getOrgLicenseKey.mockResolvedValue('mg_ent_xxx');
    fetchMock.mockRejectedValue(new Error('connect ECONNREFUSED'));
    const res = await POST();
    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body.error).toBe('stripe_unreachable');
  });

  it('returns 502 stripe_unreachable when the upstream returns 404 (handler not shipped)', async () => {
    safeAuth.mockResolvedValue({ orgRole: 'org:admin', orgId: 'org_x' });
    getOrgLicenseKey.mockResolvedValue('mg_ent_xxx');
    fetchMock.mockResolvedValue(new Response('not found', { status: 404 }));
    const res = await POST();
    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body.error).toBe('stripe_unreachable');
  });

  it('forwards a successful upstream test-webhook trigger', async () => {
    safeAuth.mockResolvedValue({ orgRole: 'org:admin', orgId: 'org_x' });
    getOrgLicenseKey.mockResolvedValue('mg_ent_xxx');
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ event_id: 'evt_test_123' }), { status: 200 }),
    );
    const res = await POST();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.event_id).toBe('evt_test_123');
    const call = fetchMock.mock.calls[0];
    expect(call[0]).toMatch(/\/api\/v1\/admin\/test-stripe-webhook$/);
    expect(call[1].method).toBe('POST');
    expect(call[1].headers['X-License-Key']).toBe('mg_ent_xxx');
    // Backend AdminGuard requires both headers (closes 13.8 backend integration).
    expect(call[1].headers['X-Admin-User-ID']).toBe('user_admin_1');
  });

  // P5-ADMIN-001: the backend AdminGuard now also requires X-Admin-Secret;
  // the proxy must inject it (from the server-only ADMIN_API_SECRET) so the
  // Test-webhook button keeps working against an admin while a direct
  // public-API call without the secret is rejected.
  it('forwards the X-Admin-Secret shared secret when ADMIN_API_SECRET is set', async () => {
    vi.stubEnv('ADMIN_API_SECRET', 'shh-admin-secret');
    safeAuth.mockResolvedValue({ orgRole: 'org:admin', orgId: 'org_x' });
    getOrgLicenseKey.mockResolvedValue('mg_ent_xxx');
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ event_id: 'evt_test_123' }), { status: 200 }),
    );
    const res = await POST();
    expect(res.status).toBe(200);
    const call = fetchMock.mock.calls[0];
    expect(call[1].headers['X-Admin-User-ID']).toBe('user_admin_1');
    expect(call[1].headers['X-Admin-Secret']).toBe('shh-admin-secret');
    vi.unstubAllEnvs();
  });
});
