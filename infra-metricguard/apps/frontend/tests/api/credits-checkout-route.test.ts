// Audit batch rank=20 — POST /api/credits/checkout proxy route coverage.
//
// Mirrors the tests/api/clerk-memberships-route.test.ts pattern:
// vi.hoisted for the getOrgLicenseKey mock + vi.stubGlobal('fetch', …).

import { describe, it, expect, vi, beforeEach } from 'vitest';

const { getOrgLicenseKeyMock } = vi.hoisted(() => ({
  getOrgLicenseKeyMock: vi.fn<() => Promise<string | null>>(),
}));
vi.mock('@/lib/api-server', () => ({ getOrgLicenseKey: getOrgLicenseKeyMock }));

const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);

import { POST } from '@/app/api/credits/checkout/route';
import { NextRequest } from 'next/server';

function jsonReq(body: object): NextRequest {
  return new NextRequest('http://localhost/api/credits/checkout', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  getOrgLicenseKeyMock.mockReset();
  fetchMock.mockReset();
});

describe('POST /api/credits/checkout', () => {
  it('returns 401 when no license is configured', async () => {
    getOrgLicenseKeyMock.mockResolvedValue(null);
    const res = await POST(jsonReq({ bundle: 'starter' }));
    expect(res.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('forwards upstream JSON 200 with body and status', async () => {
    getOrgLicenseKeyMock.mockResolvedValue('mg_credits_key');
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ url: 'https://stripe.test/session' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    const res = await POST(jsonReq({ bundle: 'starter' }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.url).toBe('https://stripe.test/session');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain('/api/v1/billing/credits/checkout');
    const headers = (init as RequestInit).headers as Record<string, string>;
    expect(headers['X-License-Key']).toBe('mg_credits_key');
    expect(headers['Content-Type']).toBe('application/json');
  });

  it('forwards 402 no_credits response shape and status', async () => {
    getOrgLicenseKeyMock.mockResolvedValue('mg_credits_key');
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'no_credits' }), {
        status: 402,
        headers: { 'content-type': 'application/json' },
      }),
    );
    const res = await POST(jsonReq({ bundle: 'starter' }));
    expect(res.status).toBe(402);
    const body = await res.json();
    expect(body.error).toBe('no_credits');
  });

  it('wraps non-JSON upstream body as { error: <text> } preserving status', async () => {
    getOrgLicenseKeyMock.mockResolvedValue('mg_credits_key');
    fetchMock.mockResolvedValueOnce(
      new Response('upstream blew up', {
        status: 500,
        headers: { 'content-type': 'text/plain' },
      }),
    );
    const res = await POST(jsonReq({ bundle: 'starter' }));
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.error).toBe('upstream blew up');
  });
});
