import { describe, it, expect, vi, afterEach } from 'vitest';

// P5-ADMIN-001 (pre-launch Phase 5): adminApiHeaders builds the server-to-
// server headers the admin proxy attaches when calling the Go API. The
// backend AdminGuard now requires BOTH the (knowable) X-Admin-User-ID and
// the shared X-Admin-Secret, so this helper must inject the secret from the
// server-only ADMIN_API_SECRET env var and never expose it to the browser.

import { adminApiHeaders } from '@/lib/admin-headers';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('adminApiHeaders', () => {
  it('includes X-Admin-User-ID and X-Admin-Secret when ADMIN_API_SECRET is set', () => {
    vi.stubEnv('ADMIN_API_SECRET', 'shh-admin-secret');
    const h = adminApiHeaders('user_founder');
    expect(h['X-Admin-User-ID']).toBe('user_founder');
    expect(h['X-Admin-Secret']).toBe('shh-admin-secret');
  });

  it('omits X-Admin-Secret when ADMIN_API_SECRET is unset (backend then fails closed)', () => {
    vi.stubEnv('ADMIN_API_SECRET', '');
    const h = adminApiHeaders('user_founder');
    expect(h['X-Admin-User-ID']).toBe('user_founder');
    expect(h['X-Admin-Secret']).toBeUndefined();
  });

  it('reads ADMIN_API_SECRET at call time (not module load)', () => {
    vi.stubEnv('ADMIN_API_SECRET', 'first');
    expect(adminApiHeaders('u')['X-Admin-Secret']).toBe('first');
    vi.stubEnv('ADMIN_API_SECRET', 'second');
    expect(adminApiHeaders('u')['X-Admin-Secret']).toBe('second');
  });
});
