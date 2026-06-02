import { getOrgLicenseKey } from "@/lib/api-server";
import {
  fixtureReservations, fixtureLedger, fixtureAutoRefill, validateCouponFixture,
  type AutoRefillState, type CouponValidation,
} from './fixtures';
import type { LedgerInput, LedgerReservation } from './ledger';

const API_URL = process.env.NEXT_PUBLIC_API_URL || process.env.METRICGUARD_API_URL || 'https://api.metricguard.io';

function useFixtures(): boolean {
  return process.env.MG_CREDITS_USE_FIXTURES === '1';
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const key = await getOrgLicenseKey();
  if (!key) throw new Error('no_license');
  const res = await fetch(`${API_URL}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', 'X-License-Key': key, ...(init?.headers || {}) },
    cache: 'no-store',
  });
  if (!res.ok) throw new Error(`api_${res.status}`);
  return res.json() as Promise<T>;
}

export async function fetchReservations(): Promise<LedgerReservation[]> {
  if (useFixtures()) return fixtureReservations();
  return call<LedgerReservation[]>('/api/v1/credits/reservations');
}

export async function fetchLedger(): Promise<LedgerInput> {
  if (useFixtures()) return fixtureLedger();
  return call<LedgerInput>('/api/v1/credits/ledger');
}

export async function fetchAutoRefill(): Promise<AutoRefillState> {
  if (useFixtures()) return fixtureAutoRefill();
  return call<AutoRefillState>('/api/v1/credits/auto-refill');
}

export async function validateCoupon(code: string): Promise<CouponValidation> {
  if (useFixtures()) return validateCouponFixture(code);
  return call<CouponValidation>('/api/v1/coupons/validate', {
    method: 'POST',
    body: JSON.stringify({ code }),
  });
}

export async function releaseReservation(id: string): Promise<{ released: boolean }> {
  if (useFixtures()) return { released: true };
  // Audit batch rank=4 — was POST /credits/reservations/{id}/release which
  // 404s; the Go handler at credits.go:223 (CreditsHandler.Release) is
  // POST /credits/release with body {reservation_id: id}. The upstream
  // returns {ok: true}; map it to the {released: boolean} the frontend
  // already consumes.
  const out = await call<{ ok?: boolean; released?: boolean }>(
    '/api/v1/credits/release',
    {
      method: 'POST',
      body: JSON.stringify({ reservation_id: id }),
    },
  );
  return { released: out.released ?? out.ok ?? false };
}

export async function updateAutoRefill(patch: Partial<AutoRefillState>): Promise<AutoRefillState> {
  if (useFixtures()) return { ...fixtureAutoRefill(), ...patch };
  return call<AutoRefillState>('/api/v1/credits/auto-refill', { method: 'PATCH', body: JSON.stringify(patch) });
}
