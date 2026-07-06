// Audit batch rank=19 — behavioral tests for the Credits page server-side
// data loaders at src/app/(dashboard)/credits/_data.ts.
//
// Regression pin for commit 1c3f73706:
//   "fix(frontend/credits): wrap loadLedger/loadReservations/loadAutoRefill
//    in defensive try/catch"
// Before that commit, an uncaught fetch reject from any of the three
// below-the-fold loaders bubbled past its <Suspense> island and replaced
// the entire /credits route with "Page failed to load". loadAboveFold has
// a NESTED structure: an INNER `.catch` on fetchLedger inside the
// Promise.all + an OUTER try/catch around the whole block. The inner catch
// keeps the page above-the-fold green when only the ledger feed dies; the
// outer catch is the last-resort safe default for balance failures.
//
// We mock the transport seams (@/lib/api-server, @/lib/credits/api) and stub
// global.fetch for the inline `call()` helper. Each loader gets three rows:
// happy path, no-license, fetch-throws.

import { describe, it, expect, beforeEach, vi, type Mock } from 'vitest';

// vi.mock factories must be self-contained — we expose getters on
// vi.hoisted() so individual tests can override per-case behavior.
const mocks = vi.hoisted(() => ({
  getOrgLicenseKey: vi.fn<() => Promise<string | null>>(),
  fetchLedger: vi.fn(),
  fetchReservations: vi.fn(),
  fetchAutoRefill: vi.fn(),
}));

vi.mock('@/lib/api-server', () => ({
  getOrgLicenseKey: mocks.getOrgLicenseKey,
}));

vi.mock('@/lib/credits/api', () => ({
  fetchLedger: mocks.fetchLedger,
  fetchReservations: mocks.fetchReservations,
  fetchAutoRefill: mocks.fetchAutoRefill,
}));

beforeEach(() => {
  mocks.getOrgLicenseKey.mockReset();
  mocks.fetchLedger.mockReset();
  mocks.fetchReservations.mockReset();
  mocks.fetchAutoRefill.mockReset();
  // Default: license present so the inline call() doesn't short-circuit.
  mocks.getOrgLicenseKey.mockResolvedValue('mg_credits_fake_key');
  vi.unstubAllGlobals();
});

function stubFetch(impl: (path: string) => Promise<Response>): Mock {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString();
    return impl(url);
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock as unknown as Mock;
}

function okJson<T>(body: T): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

async function freshLoaders() {
  // Re-import so vi.mock factories run with the latest closures.
  vi.resetModules();
  return await import('@/app/(dashboard)/credits/_data');
}

describe('loadAboveFold', () => {
  it('happy path — returns kind:"ok" with wired balance + hasPriorPurchase=true', async () => {
    stubFetch(async (path) => {
      if (path.endsWith('/api/v1/credits/balance')) return okJson({ available: 12, reserved: 3 });
      throw new Error(`unexpected fetch ${path}`);
    });
    mocks.fetchLedger.mockResolvedValue({
      purchases: [{ id: 'p1', credits: 10, amount_cents: 1000, status: 'paid', created_at: '2026-01-01' }],
      coupons: [],
      reservations: [],
      balanceNow: 12,
    });
    const { loadAboveFold } = await freshLoaders();
    const out = await loadAboveFold();
    expect(out).toEqual({
      kind: 'ok',
      balance: { available: 12, reserved: 3 },
      hasPriorPurchase: true,
    });
  });

  // Audit batch rank=30 — getOrgLicenseKey returning null trips the
  // outer catch (call() throws 'no_license'), so the discriminated
  // shape is kind:'unavailable' rather than the pre-fix zeroed PageInitial.
  it('getOrgLicenseKey returns null → kind:"unavailable"', async () => {
    mocks.getOrgLicenseKey.mockResolvedValue(null);
    stubFetch(async () => {
      throw new Error('should not reach fetch when license is null');
    });
    mocks.fetchLedger.mockResolvedValue({ purchases: [], coupons: [], reservations: [], balanceNow: 0 });
    const { loadAboveFold } = await freshLoaders();
    const out = await loadAboveFold();
    expect(out).toEqual({ kind: 'unavailable' });
  });

  // Audit batch rank=30 — balance fetch throw also produces kind:'unavailable'
  // because the credits page must show "Balance temporarily unavailable" for
  // paying customers, not balance:0.
  it('outer-catch — balance fetch throws → kind:"unavailable"', async () => {
    stubFetch(async (path) => {
      if (path.endsWith('/api/v1/credits/balance')) throw new Error('econn_reset');
      return okJson({});
    });
    mocks.fetchLedger.mockResolvedValue({ purchases: [], coupons: [], reservations: [], balanceNow: 0 });
    const { loadAboveFold } = await freshLoaders();
    const out = await loadAboveFold();
    expect(out).toEqual({ kind: 'unavailable' });
  });

  // Inner-vs-outer catch nuance — fetchLedger throws but balance succeeds.
  // The inner `.catch` on the fetchLedger row keeps the above-fold alive with
  // hasPriorPurchase=false rather than collapsing the whole
  // PageInitial to kind:'unavailable'.
  it('inner-catch — fetchLedger throws but balance succeeds → kind:"ok" with hasPriorPurchase=false', async () => {
    stubFetch(async (path) => {
      if (path.endsWith('/api/v1/credits/balance')) return okJson({ available: 7, reserved: 1 });
      throw new Error(`unexpected fetch ${path}`);
    });
    mocks.fetchLedger.mockRejectedValue(new Error('upstream_ledger_down'));
    const { loadAboveFold } = await freshLoaders();
    const out = await loadAboveFold();
    expect(out).toEqual({
      kind: 'ok',
      balance: { available: 7, reserved: 1 },
      hasPriorPurchase: false,
    });
  });
});

// Regression pin for commit 1c3f73706 — these three loaders MUST catch
// their own throws because they are awaited inside <Suspense> islands and
// any uncaught reject replaces the entire /credits page with the error
// boundary's "Page failed to load" shell.

describe('loadLedger', () => {
  it('happy path — returns wired LedgerInput', async () => {
    const wired = { purchases: [], coupons: [], reservations: [], balanceNow: 17 };
    mocks.fetchLedger.mockResolvedValue(wired);
    const { loadLedger } = await freshLoaders();
    await expect(loadLedger()).resolves.toEqual(wired);
  });

  it('getOrgLicenseKey returns null (via fetchLedger throw) → safe default', async () => {
    // fetchLedger is mocked at module boundary; the no-license condition
    // manifests as a thrown rejection from the underlying call().
    mocks.fetchLedger.mockRejectedValue(new Error('no_license'));
    const { loadLedger } = await freshLoaders();
    await expect(loadLedger()).resolves.toEqual({
      purchases: [],
      coupons: [],
      reservations: [],
      balanceNow: 0,
    });
  });

  it('underlying fetch throws → safe default', async () => {
    mocks.fetchLedger.mockRejectedValue(new Error('econn_reset'));
    const { loadLedger } = await freshLoaders();
    await expect(loadLedger()).resolves.toEqual({
      purchases: [],
      coupons: [],
      reservations: [],
      balanceNow: 0,
    });
  });
});

describe('loadReservations', () => {
  it('happy path — returns wired reservation list', async () => {
    const wired = [
      { id: 'r1', repo: 'a', branch: 'main', credits: 1, created_at: '2026', expires_at: '2026', state: 'active' as const },
    ];
    mocks.fetchReservations.mockResolvedValue(wired);
    const { loadReservations } = await freshLoaders();
    await expect(loadReservations()).resolves.toEqual(wired);
  });

  it('getOrgLicenseKey returns null (via fetchReservations throw) → []', async () => {
    mocks.fetchReservations.mockRejectedValue(new Error('no_license'));
    const { loadReservations } = await freshLoaders();
    await expect(loadReservations()).resolves.toEqual([]);
  });

  it('underlying fetch throws → []', async () => {
    mocks.fetchReservations.mockRejectedValue(new Error('econn_reset'));
    const { loadReservations } = await freshLoaders();
    await expect(loadReservations()).resolves.toEqual([]);
  });
});

describe('loadAutoRefill', () => {
  const DEFAULT_AR = { enabled: false, threshold_credits: 5, payment_method_last4: null };

  it('happy path — returns wired AutoRefillState', async () => {
    const wired = { enabled: true, threshold_credits: 10, payment_method_last4: '4242' };
    mocks.fetchAutoRefill.mockResolvedValue(wired);
    const { loadAutoRefill } = await freshLoaders();
    await expect(loadAutoRefill()).resolves.toEqual(wired);
  });

  it('getOrgLicenseKey returns null (via fetchAutoRefill throw) → safe default', async () => {
    mocks.fetchAutoRefill.mockRejectedValue(new Error('no_license'));
    const { loadAutoRefill } = await freshLoaders();
    await expect(loadAutoRefill()).resolves.toEqual(DEFAULT_AR);
  });

  it('underlying fetch throws → safe default', async () => {
    mocks.fetchAutoRefill.mockRejectedValue(new Error('econn_reset'));
    const { loadAutoRefill } = await freshLoaders();
    await expect(loadAutoRefill()).resolves.toEqual(DEFAULT_AR);
  });
});
