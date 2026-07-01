import { beforeEach, describe, expect, it, vi } from 'vitest';

const cache = new Map<string, unknown>();

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  revalidateTag: vi.fn(),
}));

vi.mock('@clerk/nextjs/server', () => ({
  auth: mocks.auth,
}));

vi.mock('next/cache', () => ({
  unstable_cache:
    <T,>(fn: () => Promise<T>, keyParts: unknown[]) =>
    async () => {
      const key = JSON.stringify(keyParts);
      if (cache.has(key)) return cache.get(key) as T;
      const value = await fn();
      cache.set(key, value);
      return value;
    },
  revalidateTag: mocks.revalidateTag,
}));

function clerkOrg(privateMetadata: Record<string, unknown>): Response {
  return new Response(
    JSON.stringify({
      private_metadata: privateMetadata,
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
}

beforeEach(() => {
  cache.clear();
  vi.resetModules();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  mocks.auth.mockReset();
  mocks.revalidateTag.mockReset();
  mocks.auth.mockResolvedValue({ orgId: 'org_cache_test' });
});

describe('getOrgLicenseKey cache behavior', () => {
  it('returns null without touching Clerk when the publishable key is not configured', async () => {
    vi.stubEnv('NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY', '');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const { getOrgLicenseKey } = await import('@/lib/api-server');

    await expect(getOrgLicenseKey()).resolves.toBeNull();
    expect(mocks.auth).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not cache missing Clerk private metadata as a 60-second null license key', async () => {
    vi.stubEnv('NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY', 'pk_test_aaaaaaaaaaaaaaaaaaaaaaaa');
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(clerkOrg({}))
      .mockResolvedValueOnce(clerkOrg({ metricguard_license_key: 'mg_credits_recovered' }));
    vi.stubGlobal('fetch', fetchMock);

    const { getOrgLicenseKey } = await import('@/lib/api-server');

    await expect(getOrgLicenseKey()).resolves.toBeNull();
    await expect(getOrgLicenseKey()).resolves.toBe('mg_credits_recovered');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(mocks.revalidateTag).toHaveBeenCalledWith('license-key:org_cache_test');
  });
});
