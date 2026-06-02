// Audit batch rank=20 — GET /api/credits/balance proxy route coverage.

import { describe, it, expect, vi, beforeEach } from 'vitest';

const { getOrgLicenseKeyMock } = vi.hoisted(() => ({
  getOrgLicenseKeyMock: vi.fn<() => Promise<string | null>>(),
}));
vi.mock('@/lib/api-server', () => ({ getOrgLicenseKey: getOrgLicenseKeyMock }));

const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);

import { GET } from '@/app/api/credits/balance/route';

beforeEach(() => {
  getOrgLicenseKeyMock.mockReset();
  fetchMock.mockReset();
});

describe('GET /api/credits/balance', () => {
  it('returns 401 when no license is configured', async () => {
    getOrgLicenseKeyMock.mockResolvedValue(null);
    const res = await GET();
    expect(res.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('forwards upstream JSON 200', async () => {
    getOrgLicenseKeyMock.mockResolvedValue('mg_credits_key');
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ credits: 12, reserved: 3, available: 9 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ credits: 12, reserved: 3, available: 9 });

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain('/api/v1/credits/balance');
    const headers = (init as RequestInit).headers as Record<string, string>;
    expect(headers['X-License-Key']).toBe('mg_credits_key');
  });

  it('wraps text-body 500 as { error: <text> } preserving status', async () => {
    getOrgLicenseKeyMock.mockResolvedValue('mg_credits_key');
    fetchMock.mockResolvedValueOnce(
      new Response('db error', {
        status: 500,
        headers: { 'content-type': 'text/plain' },
      }),
    );
    const res = await GET();
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.error).toBe('db error');
  });

  it('forwards JSON 502', async () => {
    getOrgLicenseKeyMock.mockResolvedValue('mg_credits_key');
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'upstream_unavailable' }), {
        status: 502,
        headers: { 'content-type': 'application/json' },
      }),
    );
    const res = await GET();
    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body.error).toBe('upstream_unavailable');
  });
});
