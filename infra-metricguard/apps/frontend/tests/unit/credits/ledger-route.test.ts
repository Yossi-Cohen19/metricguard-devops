import { describe, it, expect, beforeEach, vi } from 'vitest';

// Audit batch rank=52 (R934-followup infra-metricguard audit, MEDIUM).
// Mirrors reservations-route.test.ts vi.mock + MG_CREDITS_USE_FIXTURES
// pattern. Pins the no_license → 401 and api_500 → 502 string-literal
// contract surface across the credits proxy routes.

const mocks = vi.hoisted(() => ({
  fetchLedger: vi.fn(),
}));

vi.mock('@/lib/credits/api', () => ({
  fetchLedger: mocks.fetchLedger,
  releaseReservation: vi.fn(),
}));

beforeEach(() => {
  mocks.fetchLedger.mockReset();
});

describe('GET /api/credits/ledger', () => {
  it('returns 200 with the upstream ledger payload', async () => {
    mocks.fetchLedger.mockResolvedValueOnce({
      purchases: [],
      coupons: [],
      reservations: [],
      balanceNow: 0,
    });
    const { GET } = await import('@/app/api/credits/ledger/route');
    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveProperty('balanceNow');
  });

  it('maps no_license to 401', async () => {
    mocks.fetchLedger.mockRejectedValueOnce(new Error('no_license'));
    const { GET } = await import('@/app/api/credits/ledger/route');
    const res = await GET();
    expect(res.status).toBe(401);
  });

  it('returns 502 on upstream API failure', async () => {
    mocks.fetchLedger.mockRejectedValueOnce(new Error('api_500'));
    const { GET } = await import('@/app/api/credits/ledger/route');
    const res = await GET();
    expect(res.status).toBe(502);
  });
});
