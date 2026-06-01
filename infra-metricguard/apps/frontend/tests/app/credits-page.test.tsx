import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const PAGE = resolve(__dirname, '../../src/app/(dashboard)/credits/page.tsx');

describe('credits/page.tsx — RSC shell shape', () => {
  const src = readFileSync(PAGE, 'utf8');

  it('is NOT a client component (no "use client" directive)', () => {
    expect(src).not.toMatch(/^["']use client["'];?/m);
  });

  it('default export is async (RSC convention)', () => {
    expect(src).toMatch(/export\s+default\s+async\s+function/);
  });

  it('renders the CreditsHero, BundleLadder, LedgerTable, AutoRefillToggle, CouponRedeemForm, ReservationsDrawer', () => {
    for (const name of ['CreditsHero', 'BundleLadder', 'LedgerTable', 'AutoRefillToggle', 'CouponRedeemForm', 'ReservationsDrawer']) {
      expect(src.includes(`<${name}`), `missing <${name}`).toBe(true);
    }
  });

  it('wraps each below-the-fold island in <Suspense fallback=...>', () => {
    // 3 below-the-fold suspense islands minimum (ledger, auto-refill, reservations-drawer client wrapper)
    const count = (src.match(/<Suspense\b/g) || []).length;
    expect(count).toBeGreaterThanOrEqual(3);
  });

  it('does NOT call auth() or cookies() above the first <Suspense> (silent PPR downgrade guard)', () => {
    const suspIdx = src.indexOf('<Suspense');
    if (suspIdx === -1) return;
    const above = src.slice(0, suspIdx);
    expect(above).not.toMatch(/\bauth\(/);
    expect(above).not.toMatch(/\bcookies\(/);
  });
});
