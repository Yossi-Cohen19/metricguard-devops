// Audit batch rank=20 — GET + PATCH /api/credits/auto-refill proxy route
// coverage. PATCH now matches GET's no_license → 401 mapping and rejects
// malformed bodies with 400 (added in the same batch as a follow-on to the
// missing Zod-style guard).

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  fetchAutoRefill: vi.fn(),
  updateAutoRefill: vi.fn(),
}));
vi.mock('@/lib/credits/api', () => ({
  fetchAutoRefill: mocks.fetchAutoRefill,
  updateAutoRefill: mocks.updateAutoRefill,
}));

import { GET, PATCH } from '@/app/api/credits/auto-refill/route';

beforeEach(() => {
  mocks.fetchAutoRefill.mockReset();
  mocks.updateAutoRefill.mockReset();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

function patchReq(body: unknown, raw: boolean = false): Request {
  return new Request('http://localhost/api/credits/auto-refill', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: raw ? (body as string) : JSON.stringify(body),
  });
}

describe('GET /api/credits/auto-refill', () => {
  it('happy path — forwards lib output', async () => {
    mocks.fetchAutoRefill.mockResolvedValue({
      enabled: true,
      threshold_credits: 5,
      payment_method_last4: '4242',
    });
    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.enabled).toBe(true);
    expect(body.threshold_credits).toBe(5);
  });

  it('maps no_license → 401', async () => {
    mocks.fetchAutoRefill.mockRejectedValue(new Error('no_license'));
    const res = await GET();
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error).toBe('Unauthorized');
  });

  it('maps other upstream errors → 502', async () => {
    mocks.fetchAutoRefill.mockRejectedValue(new Error('api_500'));
    const res = await GET();
    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body.error).toBe('api_500');
  });
});

describe('PATCH /api/credits/auto-refill', () => {
  it('happy path — forwards body shape to updateAutoRefill', async () => {
    mocks.updateAutoRefill.mockResolvedValue({
      enabled: true,
      threshold_credits: 10,
      payment_method_last4: '4242',
    });
    const res = await PATCH(patchReq({ enabled: true, threshold_credits: 10 }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.threshold_credits).toBe(10);
    expect(mocks.updateAutoRefill).toHaveBeenCalledWith({
      enabled: true,
      threshold_credits: 10,
    });
  });

  it('returns 400 on malformed JSON body', async () => {
    const res = await PATCH(patchReq('{not json', true));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toMatch(/invalid json/i);
    expect(mocks.updateAutoRefill).not.toHaveBeenCalled();
  });

  it('returns 400 on unknown field', async () => {
    const res = await PATCH(patchReq({ enabled: true, badField: 1 }));
    expect(res.status).toBe(400);
    expect(mocks.updateAutoRefill).not.toHaveBeenCalled();
  });

  it('returns 400 when threshold_credits is out of range', async () => {
    const res = await PATCH(patchReq({ threshold_credits: 0 }));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toMatch(/threshold_credits/);
  });

  it('returns 400 when payment_method_last4 has wrong shape', async () => {
    const res = await PATCH(patchReq({ payment_method_last4: 'abcd' }));
    expect(res.status).toBe(400);
  });

  // Audit batch rank=20 — pre-fix PATCH wrapped no_license to 502 just like
  // any other catch; now it mirrors GET and returns 401 instead.
  it('maps no_license → 401', async () => {
    mocks.updateAutoRefill.mockRejectedValue(new Error('no_license'));
    const res = await PATCH(patchReq({ enabled: false }));
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error).toBe('Unauthorized');
  });

  it('maps other upstream errors → 502', async () => {
    mocks.updateAutoRefill.mockRejectedValue(new Error('api_500'));
    const res = await PATCH(patchReq({ enabled: false }));
    expect(res.status).toBe(502);
  });
});
