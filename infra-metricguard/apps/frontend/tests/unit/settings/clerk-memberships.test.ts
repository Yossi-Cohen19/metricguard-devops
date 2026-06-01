import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fetchOrgMemberships, type Membership } from '@/lib/settings/clerk-memberships';

const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);

beforeEach(() => fetchMock.mockReset());

describe('fetchOrgMemberships', () => {
  it('returns [] when CLERK_SECRET_KEY missing', async () => {
    const out = await fetchOrgMemberships('org_123', '');
    expect(out).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('calls Clerk /v1/organizations/{orgId}/memberships with Bearer', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({
        data: [
          { id: 'mem_1', role: 'org:admin', public_user_data: { user_id: 'u1', identifier: 'alice@x.com', first_name: 'Alice', last_name: 'A', image_url: 'https://img/a' } },
          { id: 'mem_2', role: 'org:viewer', public_user_data: { user_id: 'u2', identifier: 'bob@x.com', first_name: 'Bob', last_name: 'B', image_url: 'https://img/b' } },
        ],
        total_count: 2,
      }), { status: 200 }),
    );
    const out: Membership[] = await fetchOrgMemberships('org_123', 'sk_test_xxx');
    expect(out).toHaveLength(2);
    expect(out[0].role).toBe('org:admin');
    expect(out[0].email).toBe('alice@x.com');
    expect(fetchMock.mock.calls[0][0]).toContain('/organizations/org_123/memberships');
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer sk_test_xxx');
  });

  it('returns [] on upstream non-200 (degrades silently to demoted matrix)', async () => {
    fetchMock.mockResolvedValue(new Response('', { status: 500 }));
    const out = await fetchOrgMemberships('org_123', 'sk_test_xxx');
    expect(out).toEqual([]);
  });
});
