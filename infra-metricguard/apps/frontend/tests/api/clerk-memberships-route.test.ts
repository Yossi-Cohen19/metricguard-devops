import { describe, it, expect, vi, beforeEach } from 'vitest';

const { authMock } = vi.hoisted(() => ({ authMock: vi.fn() }));
vi.mock('@clerk/nextjs/server', () => ({ auth: authMock }));
const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);

import { PATCH, DELETE } from '@/app/api/proxy/clerk/memberships/[memberId]/route';

function req(memberId: string, body?: object, method: 'PATCH' | 'DELETE' = 'PATCH') {
  return new Request(`http://localhost/api/proxy/clerk/memberships/${memberId}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
}

beforeEach(() => {
  authMock.mockReset();
  fetchMock.mockReset();
  process.env.CLERK_SECRET_KEY = 'sk_test_xxx';
});

describe('PATCH /api/proxy/clerk/memberships/[memberId]', () => {
  it('returns 401 when no session', async () => {
    authMock.mockResolvedValue({ orgId: null, orgRole: null, userId: null });
    const res = await PATCH(req('mem_other', { role: 'org:viewer' }), { params: Promise.resolve({ memberId: 'mem_other' }) });
    expect(res.status).toBe(401);
  });

  it('returns 403 when caller is not org:admin', async () => {
    authMock.mockResolvedValue({ orgId: 'org_1', orgRole: 'org:viewer', userId: 'u_caller' });
    const res = await PATCH(req('mem_other', { role: 'org:viewer' }), { params: Promise.resolve({ memberId: 'mem_other' }) });
    expect(res.status).toBe(403);
  });

  it('BLOCKS self-demotion (admin removing own admin role) with 422', async () => {
    authMock.mockResolvedValue({ orgId: 'org_1', orgRole: 'org:admin', userId: 'u_caller' });
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ public_user_data: { user_id: 'u_caller' }, role: 'org:admin' }), { status: 200 }),
    );
    const res = await PATCH(req('mem_self', { role: 'org:viewer' }), { params: Promise.resolve({ memberId: 'mem_self' }) });
    expect(res.status).toBe(422);
    const json = await res.json();
    expect(json.error).toMatch(/cannot remove your own admin role/i);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('allows admin to promote another viewer to admin', async () => {
    authMock.mockResolvedValue({ orgId: 'org_1', orgRole: 'org:admin', userId: 'u_caller' });
    fetchMock
      .mockResolvedValueOnce(new Response(JSON.stringify({ public_user_data: { user_id: 'u_other' }, role: 'org:viewer' }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 'mem_other', role: 'org:admin' }), { status: 200 }));
    const res = await PATCH(req('mem_other', { role: 'org:admin' }), { params: Promise.resolve({ memberId: 'mem_other' }) });
    expect(res.status).toBe(200);
  });
});

describe('DELETE /api/proxy/clerk/memberships/[memberId]', () => {
  it('BLOCKS deleting own membership with 422', async () => {
    authMock.mockResolvedValue({ orgId: 'org_1', orgRole: 'org:admin', userId: 'u_caller' });
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ public_user_data: { user_id: 'u_caller' }, role: 'org:admin' }), { status: 200 }),
    );
    const res = await DELETE(req('mem_self', undefined, 'DELETE'), { params: Promise.resolve({ memberId: 'mem_self' }) });
    expect(res.status).toBe(422);
  });
});
