import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// P5-ADMIN-001 / P5-ADMIN-002 (pre-launch Phase 5): getAdminUserId is the
// single source of truth for the founder gate. It must return null for
// logged-out callers, non-founder callers, and unconfigured deploys, and
// must hard-refuse the dev short-circuit in production. ADMIN_USER_ID is
// captured at module load, so each case re-imports the module under a fresh
// stubbed env (vi.resetModules + dynamic import).

const authMock = vi.fn();

async function loadGetAdminUserId(env: {
  ADMIN_USER_ID?: string;
  NODE_ENV?: string;
  NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY?: string;
}) {
  vi.resetModules();
  vi.stubEnv('ADMIN_USER_ID', env.ADMIN_USER_ID ?? '');
  vi.stubEnv('NODE_ENV', env.NODE_ENV ?? 'test');
  vi.stubEnv(
    'NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY',
    env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY ?? '',
  );
  vi.doMock('@clerk/nextjs/server', () => ({ auth: authMock }));
  const mod = await import('@/lib/admin-auth');
  return mod.getAdminUserId;
}

const CLERK_KEY = 'pk_test_aaaaaaaaaaaaaaaaaaaaaaaa';

beforeEach(() => {
  authMock.mockReset();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.doUnmock('@clerk/nextjs/server');
});

describe('getAdminUserId — founder gate', () => {
  it('returns the user id when the Clerk session matches ADMIN_USER_ID (founder allowed)', async () => {
    authMock.mockResolvedValue({ userId: 'user_founder' });
    const getAdminUserId = await loadGetAdminUserId({
      ADMIN_USER_ID: 'user_founder',
      NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: CLERK_KEY,
    });
    expect(await getAdminUserId()).toBe('user_founder');
  });

  it('returns null when there is no Clerk session (logged-out denied)', async () => {
    authMock.mockResolvedValue({ userId: null });
    const getAdminUserId = await loadGetAdminUserId({
      ADMIN_USER_ID: 'user_founder',
      NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: CLERK_KEY,
    });
    expect(await getAdminUserId()).toBeNull();
  });

  it('returns null when a signed-in non-founder calls it (member/org-admin denied)', async () => {
    authMock.mockResolvedValue({ userId: 'user_someone_else' });
    const getAdminUserId = await loadGetAdminUserId({
      ADMIN_USER_ID: 'user_founder',
      NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: CLERK_KEY,
    });
    expect(await getAdminUserId()).toBeNull();
  });

  it('returns null when Clerk is configured but ADMIN_USER_ID is unset (fail closed)', async () => {
    authMock.mockResolvedValue({ userId: 'user_anyone' });
    const getAdminUserId = await loadGetAdminUserId({
      ADMIN_USER_ID: '',
      NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: CLERK_KEY,
    });
    expect(await getAdminUserId()).toBeNull();
  });

  it('refuses the "dev" short-circuit in production (throws)', async () => {
    const getAdminUserId = await loadGetAdminUserId({
      ADMIN_USER_ID: 'dev',
      NODE_ENV: 'production',
    });
    await expect(getAdminUserId()).rejects.toThrow(/development-only/i);
  });
});
