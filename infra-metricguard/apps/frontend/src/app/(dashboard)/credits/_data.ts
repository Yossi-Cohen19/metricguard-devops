// Plan 2 Inc 5 Task 5.12 — Credits page server-side data loaders.
//
// Splits the page's data fetch into one above-the-fold loader (balance +
// 30-day scans + first reservations row) and three below-the-fold loaders
// each consumed by an independent <Suspense> island. This is the only
// place the Credits route reaches Clerk / the API / the cookie jar — so
// the page itself stays a pure RSC shell (no auth() / cookies() above any
// Suspense boundary, see tests/app/credits-page.test.tsx).
//
// Demo Mode is read via the shared getDemoMode() helper from Task 4.8
// rather than re-implementing the Clerk session-claims walk — keeps a
// single source-of-truth for the cookie / public-metadata swap Inc 6
// will land.

import { getOrgLicenseKey } from '@/lib/api-server';
import {
  fetchReservations,
  fetchLedger,
  fetchAutoRefill,
} from '@/lib/credits/api';
import type { LedgerReservation, LedgerInput } from '@/lib/credits/ledger';
import type { AutoRefillState } from '@/lib/credits/fixtures';
import { getDemoMode } from '@/lib/demo-mode/get-demo-mode';

const API_URL =
  process.env.NEXT_PUBLIC_API_URL ||
  process.env.METRICGUARD_API_URL ||
  'https://api.metricguard.io';

// Audit batch rank=30 — discriminated return so the page can tell
// "wallet legitimately at zero / no prior purchases" apart from
// "the API failed". Pre-fix the catch returned balance:0, which
// MISREPRESENTED paying customers' wallets when transient API errors hit.
export interface PageInitial {
  kind: "ok";
  balance: { available: number; reserved: number };
  scans30d: number;
  hasPriorPurchase: boolean;
}
export interface PageUnavailable {
  kind: "unavailable";
}
export type PageInitialResult = PageInitial | PageUnavailable;

async function call<T>(path: string): Promise<T> {
  const key = await getOrgLicenseKey();
  if (!key) throw new Error('no_license');
  const res = await fetch(`${API_URL}${path}`, {
    headers: { 'X-License-Key': key },
    cache: 'no-store',
  });
  if (!res.ok) throw new Error(`api_${res.status}`);
  return res.json() as Promise<T>;
}

export async function loadAboveFold(): Promise<PageInitialResult> {
  try {
    const [balance, overview, ledger] = await Promise.all([
      call<{ available: number; reserved: number }>('/api/v1/credits/balance'),
      call<{ scans_30d?: number }>('/api/v1/findings/overview').catch(
        () => ({ scans_30d: 0 }),
      ),
      fetchLedger().catch(
        () =>
          ({
            purchases: [],
            coupons: [],
            reservations: [],
            balanceNow: 0,
          }) as LedgerInput,
      ),
    ]);
    return {
      kind: 'ok',
      balance: {
        available: balance.available ?? 0,
        reserved: balance.reserved ?? 0,
      },
      scans30d: overview.scans_30d ?? 0,
      hasPriorPurchase: ledger.purchases.length > 0,
    };
  } catch (err) {
    // Audit batch rank=30 — structured pod-stdout line so the outage is
    // visible in logs without a Sentry dependency. Page renders
    // <ServiceUnavailable/> via the kind:'unavailable' discriminator
    // instead of returning balance:0 (which misrepresents paying
    // customers' wallets during transient API errors).
    // eslint-disable-next-line no-console
    console.error(
      '[dashboard:credits] render fallback',
      JSON.stringify({
        route: '/credits',
        loader: 'loadAboveFold',
        message: err instanceof Error ? err.message : String(err),
      }),
    );
    return { kind: 'unavailable' };
  }
}

// All three below-the-fold loaders MUST catch their own throws — they are
// awaited inside <Suspense> islands and any uncaught reject bubbles past
// the boundary to (dashboard)/error.tsx, replacing the entire /credits
// page with "Page failed to load". The asymmetry with loadAboveFold's
// existing try/catch was the root cause of the 2026-06-01 outage.
export async function loadLedger(): Promise<LedgerInput> {
  try {
    return await fetchLedger();
  } catch {
    return { purchases: [], coupons: [], reservations: [], balanceNow: 0 };
  }
}

export async function loadReservations(): Promise<LedgerReservation[]> {
  try {
    return await fetchReservations();
  } catch {
    return [];
  }
}

export async function loadAutoRefill(): Promise<AutoRefillState> {
  try {
    return await fetchAutoRefill();
  } catch {
    return { enabled: false, threshold_credits: 5, payment_method_last4: null };
  }
}

// Demo Mode lookup. Reuses the Task 4.8 helper so there is exactly one
// place reading the demo-mode source-of-truth (cookie today, org metadata
// in Inc 6). Always returns a bool — never throws — so callers can pass
// it straight into client islands as a serializable prop.
export async function isDemoMode(): Promise<boolean> {
  return getDemoMode();
}
