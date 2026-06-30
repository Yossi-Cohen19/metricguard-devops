import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
}));

vi.mock('@clerk/nextjs/server', () => ({
  auth: mocks.auth,
}));

const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);

import { GET } from '@/app/api/proxy/billing/tier-check/route';

function clerkOrg({
  privateMetadata = {},
  publicMetadata = {},
}: {
  privateMetadata?: Record<string, unknown>;
  publicMetadata?: Record<string, unknown>;
}): Response {
  return new Response(
    JSON.stringify({
      private_metadata: privateMetadata,
      public_metadata: publicMetadata,
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
}

function json(body: object, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

beforeEach(() => {
  mocks.auth.mockReset();
  fetchMock.mockReset();
  mocks.auth.mockResolvedValue({ orgId: 'org_tier_check' });
});

describe('GET /api/proxy/billing/tier-check', () => {
  it('returns 401 for no active org instead of inventing a free tier', async () => {
    mocks.auth.mockResolvedValue({ orgId: null });

    const res = await GET();

    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ error: 'no_active_org' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns 503 when Clerk metadata is unavailable instead of inventing a free tier', async () => {
    fetchMock.mockResolvedValueOnce(json({ error: 'clerk_down' }, 500));

    const res = await GET();

    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ error: 'clerk_metadata_unavailable' });
  });

  it('returns 409 while the license key is not provisioned', async () => {
    fetchMock.mockResolvedValueOnce(
      clerkOrg({ publicMetadata: { tier: 'free', stripe_customer_id: 'cus_test' } }),
    );

    const res = await GET();

    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({
      error: 'license_not_provisioned',
      stripe_customer_id: 'cus_test',
    });
  });

  it('uses license/info tier as the source of truth when a key is present', async () => {
    fetchMock
      .mockResolvedValueOnce(
        clerkOrg({
          privateMetadata: { metricguard_license_key: 'mg_credits_fake_key' },
          publicMetadata: { tier: 'free', stripe_customer_id: 'cus_test' },
        }),
      )
      .mockResolvedValueOnce(json({ tier: 'enterprise' }));

    const res = await GET();

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      tier: 'enterprise',
      stripe_customer_id: 'cus_test',
    });
  });

  it('returns 503 when the DB-backed license info lookup is unavailable', async () => {
    fetchMock
      .mockResolvedValueOnce(
        clerkOrg({
          privateMetadata: { metricguard_license_key: 'mg_credits_fake_key' },
          publicMetadata: { tier: 'enterprise' },
        }),
      )
      .mockResolvedValueOnce(json({ error: 'api_down' }, 503));

    const res = await GET();

    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ error: 'license_info_unavailable' });
  });
});
