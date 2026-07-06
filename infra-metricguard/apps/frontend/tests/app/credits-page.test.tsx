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

  it('renders the CreditsHero, BundleLadder, LedgerTable, CouponRedeemForm, ReservationsDrawer', () => {
    for (const name of ['CreditsHero', 'BundleLadder', 'LedgerTable', 'CouponRedeemForm', 'ReservationsDrawer']) {
      expect(src.includes(`<${name}`), `missing <${name}`).toBe(true);
    }
  });

  it('renders without the Auto-refill launch-deferred section', () => {
    // Lane 42 directive, 2026-07-06: remove the post-launch card whose API
    // endpoint does not exist; the launch page must not render the section.
    expect(src).not.toMatch(/AutoRefill|auto-refill|autoRefill|auto_refill/);
  });

  it('wraps each async island in <Suspense fallback=...>', () => {
    const count = (src.match(/<Suspense\b/g) || []).length;
    expect(count).toBeGreaterThanOrEqual(2);
  });

  it('does NOT call auth() or cookies() above the first <Suspense> (silent PPR downgrade guard)', () => {
    const suspIdx = src.indexOf('<Suspense');
    if (suspIdx === -1) return;
    const above = src.slice(0, suspIdx);
    expect(above).not.toMatch(/\bauth\(/);
    expect(above).not.toMatch(/\bcookies\(/);
  });
});
