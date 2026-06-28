import { describe, it, expect, vi, beforeEach } from 'vitest';

// P5-ADMIN-007 / P5-ADMIN-009 (Batch C1): pin the new global status fetchers'
// endpoints + that they forward the founder admin header.

const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);

import { fetchAdminLcflSummary, fetchAdminWebhookActivity } from '@/lib/api';

beforeEach(() => {
  fetchMock.mockReset();
});

describe('admin status fetchers', () => {
  it('fetchAdminLcflSummary calls /admin/lcfl-summary with the admin header', async () => {
    fetchMock.mockResolvedValue(new Response('[]', { status: 200 }));
    await fetchAdminLcflSummary('user_founder');
    const [url, opts] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/api\/v1\/admin\/lcfl-summary$/);
    expect(opts.headers['X-Admin-User-ID']).toBe('user_founder');
  });

  it('fetchAdminWebhookActivity calls /admin/webhook-activity', async () => {
    fetchMock.mockResolvedValue(new Response('{}', { status: 200 }));
    await fetchAdminWebhookActivity('user_founder');
    const [url] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/api\/v1\/admin\/webhook-activity$/);
  });

  it('throws on a non-ok response', async () => {
    fetchMock.mockResolvedValue(new Response('no', { status: 403 }));
    await expect(fetchAdminLcflSummary('user_founder')).rejects.toThrow(/403/);
  });
});
