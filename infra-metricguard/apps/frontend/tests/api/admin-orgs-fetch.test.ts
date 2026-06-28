import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// P5-ADMIN-004 (Batch B-2): fetchAdminOrgs builds the /admin/orgs query string
// and forwards the founder admin headers (incl. the X-Admin-Secret added in
// Batch A) to the Go API.

const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);

import { fetchAdminOrgs } from '@/lib/api';

beforeEach(() => {
  fetchMock.mockReset();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('fetchAdminOrgs', () => {
  it('builds the query string and forwards both admin headers', async () => {
    vi.stubEnv('ADMIN_API_SECRET', 'shh-admin-secret');
    fetchMock.mockResolvedValue(new Response('[]', { status: 200 }));

    await fetchAdminOrgs('user_founder', { q: 'acme corp', tier: 'enterprise' });

    const [url, opts] = fetchMock.mock.calls[0];
    expect(url).toContain('/api/v1/admin/orgs?');
    expect(url).toContain('q=acme+corp'); // URLSearchParams encodes space as +
    expect(url).toContain('tier=enterprise');
    expect(url).toContain('limit=50');
    expect(opts.headers['X-Admin-User-ID']).toBe('user_founder');
    expect(opts.headers['X-Admin-Secret']).toBe('shh-admin-secret');
  });

  it('omits empty params and defaults the limit', async () => {
    fetchMock.mockResolvedValue(new Response('[]', { status: 200 }));

    await fetchAdminOrgs('user_founder', {});

    const [url] = fetchMock.mock.calls[0];
    expect(url).not.toContain('q=');
    expect(url).not.toContain('tier=');
    expect(url).not.toContain('filter=');
    expect(url).toContain('limit=50');
  });

  it('throws on a non-ok response (so the page shows the error state)', async () => {
    fetchMock.mockResolvedValue(new Response('nope', { status: 403 }));
    await expect(fetchAdminOrgs('user_founder', {})).rejects.toThrow(/403/);
  });
});
