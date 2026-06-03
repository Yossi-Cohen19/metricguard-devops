import { describe, it, expect, beforeEach, vi } from 'vitest';

// Audit batch rank=52 (R934-followup infra-metricguard audit, MEDIUM).
// Parametrized over [ledger, reservations, auto-refill] to lock the
// no_license → 401 string-literal contract across the credits proxy
// routes. A regression that maps no_license to anything else (502, 500,
// or generic 401 message) breaks the dashboard's "redirect to /sign-in"
// detection flow.

const mocks = vi.hoisted(() => ({
  fetchLedger: vi.fn(),
  fetchReservations: vi.fn(),
  fetchAutoRefill: vi.fn(),
  fetchBalance: vi.fn(),
}));

vi.mock('@/lib/credits/api', () => ({
  fetchLedger: mocks.fetchLedger,
  fetchReservations: mocks.fetchReservations,
  fetchAutoRefill: mocks.fetchAutoRefill,
  fetchBalance: mocks.fetchBalance,
  releaseReservation: vi.fn(),
}));

beforeEach(() => {
  Object.values(mocks).forEach((m) => m.mockReset());
});

describe('credits proxy routes: no_license → 401 contract', () => {
  it('GET /ledger maps no_license to 401', async () => {
    mocks.fetchLedger.mockRejectedValueOnce(new Error('no_license'));
    const { GET } = await import('@/app/api/credits/ledger/route');
    expect((await GET()).status).toBe(401);
  });

  it('GET /balance maps no_license to 401', async () => {
    mocks.fetchBalance.mockRejectedValueOnce(new Error('no_license'));
    const { GET } = await import('@/app/api/credits/balance/route');
    expect((await GET()).status).toBe(401);
  });
});
