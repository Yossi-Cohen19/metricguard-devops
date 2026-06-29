import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const { safeAuth, getOrgLicenseKey } = vi.hoisted(() => ({
  safeAuth: vi.fn(),
  getOrgLicenseKey: vi.fn(),
}));
vi.mock('@/lib/auth-helper', () => ({ safeAuth }));
vi.mock('@/lib/api-server', () => ({ getOrgLicenseKey }));

const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);

import { POST as checkoutPost } from '@/app/api/proxy/billing/checkout/route';
import { POST as portalPost } from '@/app/api/proxy/billing/portal/route';

function portalReq(body: object): NextRequest {
  return new NextRequest('http://localhost/api/proxy/billing/portal', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  safeAuth.mockReset();
  getOrgLicenseKey.mockReset();
  fetchMock.mockReset();
});

describe('billing proxy routes', () => {
  it('checkout rejects viewers before license lookup or upstream fetch', async () => {
    safeAuth.mockResolvedValue({ orgRole: 'org:viewer', orgId: 'org_x' });

    const res = await checkoutPost();

    expect(res.status).toBe(403);
    expect(getOrgLicenseKey).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('checkout forwards admins with license key', async () => {
    safeAuth.mockResolvedValue({ orgRole: 'org:admin', orgId: 'org_x' });
    getOrgLicenseKey.mockResolvedValue('mg_ent_xxx');
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ url: 'https://stripe.test/checkout' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );

    const res = await checkoutPost();

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.url).toBe('https://stripe.test/checkout');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain('/api/v1/billing/checkout');
    expect(init.headers['X-License-Key']).toBe('mg_ent_xxx');
  });

  it('portal rejects viewers before parsing license state or forwarding', async () => {
    safeAuth.mockResolvedValue({ orgRole: 'org:viewer', orgId: 'org_x' });

    const res = await portalPost(portalReq({ return_url: 'https://dashboard.metricguard.io/settings' }));

    expect(res.status).toBe(403);
    expect(getOrgLicenseKey).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('portal forwards admins with request body and license key', async () => {
    safeAuth.mockResolvedValue({ orgRole: 'org:admin', orgId: 'org_x' });
    getOrgLicenseKey.mockResolvedValue('mg_ent_xxx');
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ url: 'https://stripe.test/portal' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );

    const res = await portalPost(portalReq({ return_url: 'https://dashboard.metricguard.io/settings' }));

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.url).toBe('https://stripe.test/portal');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain('/api/v1/billing/portal');
    expect(init.headers['X-License-Key']).toBe('mg_ent_xxx');
    expect(JSON.parse(init.body)).toEqual({
      return_url: 'https://dashboard.metricguard.io/settings',
    });
  });
});
