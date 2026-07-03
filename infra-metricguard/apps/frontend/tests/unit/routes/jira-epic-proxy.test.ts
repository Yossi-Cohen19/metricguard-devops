import { describe, it, expect, vi, beforeEach } from 'vitest';

// The route reaches the Go API via `getOrgLicenseKey()` + fetch. Stub both so
// the test exercises validation + forwarding in isolation, just like
// tests/unit/canva/share.route.test.ts pins fetch.
//
// 2026-05-30 90ddaa49b split server-only helpers out of `@/lib/api` into
// `@/lib/api-server`; this route imports the server helper dynamically.
const getOrgLicenseKey = vi.fn(async (): Promise<string | null> => 'mg_test_key');
vi.mock('@/lib/api-server', () => ({ getOrgLicenseKey }));

const fetchMock = vi.fn();

beforeEach(() => {
  getOrgLicenseKey.mockReset();
  getOrgLicenseKey.mockResolvedValue('mg_test_key');
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  process.env.METRICGUARD_API_URL = 'https://api.test';
});

function req(body: unknown): Request {
  return new Request('https://x/api/proxy/findings/jira/epic', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('POST /api/proxy/findings/jira/epic', () => {
  it('rejects empty finding_ids with 400', async () => {
    const { POST } = await import('@/app/api/proxy/findings/jira/epic/route');
    const res = await POST(req({ finding_ids: [] }));
    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects > 100 ids with 400', async () => {
    const { POST } = await import('@/app/api/proxy/findings/jira/epic/route');
    const ids = Array.from({ length: 101 }, (_, i) => `id-${i}`);
    const res = await POST(req({ finding_ids: ids }));
    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects non-string ids with 400', async () => {
    const { POST } = await import('@/app/api/proxy/findings/jira/epic/route');
    const res = await POST(req({ finding_ids: ['ok', 42, 'also-ok'] }));
    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('forwards a valid batch to the API and passes upstream body+status through', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ epic_key: 'MG-42', issues_created: 3 }), {
        status: 201,
        headers: { 'content-type': 'application/json' },
      }),
    );
    const { POST } = await import('@/app/api/proxy/findings/jira/epic/route');
    const res = await POST(req({ finding_ids: ['a', 'b', 'c'] }));
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body).toEqual({ epic_key: 'MG-42', issues_created: 3 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.test/api/v1/findings/jira/epic');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({ finding_ids: ['a', 'b', 'c'] });
    const headers = init.headers as Record<string, string>;
    expect(headers['X-License-Key']).toBe('mg_test_key');
    expect(headers['Content-Type']).toBe('application/json');
  });
});
