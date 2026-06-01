"use client";

import { useState } from 'react';
import { CreditsHero } from './credits-hero';
import { CouponRedeemForm } from './coupon-redeem-form.client';
import { CouponConfetti } from './coupon-confetti.client';
import { ReservationsDrawer } from './reservations-drawer.client';
import type { LedgerReservation } from '@/lib/credits/ledger';

// Plan 2 Inc 5 Task 5.12 — Credits balance shell.
//
// The ONE client island holding balance state. CreditsHero stays a pure
// presentational component (RSC-safe), and the post-redeem count-up plus
// the optional confetti burst all live here. Reservations are owned by
// this island too because the open/close transitions of the drawer must
// stay synchronized with the hero (click on the "reserved" chip in
// CreditsHero is delegated to the wrapper's onClick — the chip is marked
// with data-credits-open-reservations so we can find it without prop
// drilling through CreditsHero).
//
// `demoMode` arrives from page.tsx → isDemoMode() in _data.ts so the
// anonymizer in ReservationsDrawer never needs to read the cookie inside
// a client component.

export interface CreditsBalanceShellProps {
  initialAvailable: number;
  initialReserved: number;
  scans30d: number;
  reservations: LedgerReservation[];
  demoMode: boolean;
}

export function CreditsBalanceShell({
  initialAvailable,
  initialReserved,
  scans30d,
  reservations,
  demoMode,
}: CreditsBalanceShellProps) {
  const [available, setAvailable] = useState(initialAvailable);
  const [confettiKey, setConfettiKey] = useState(0);
  const [drawerOpen, setDrawerOpen] = useState(false);

  // Open the reservations drawer when the user clicks the chip in CreditsHero
  // (delegated via data-credits-open-reservations attribute on the chip).
  function onHeroClick(e: React.MouseEvent<HTMLDivElement>) {
    const target = (e.target as HTMLElement).closest(
      '[data-credits-open-reservations]',
    );
    if (target) setDrawerOpen(true);
  }

  return (
    <div className="relative" onClick={onHeroClick}>
      <CreditsHero
        available={available}
        reserved={initialReserved}
        scans30d={scans30d}
      />
      <CouponConfetti trigger={confettiKey} />
      <div className="mt-6">
        <CouponRedeemForm
          currentBalance={available}
          onSuccess={(_granted, newBalance) => {
            setAvailable(newBalance);
            setConfettiKey((k) => k + 1);
          }}
        />
      </div>
      <ReservationsDrawer
        initialRows={reservations}
        demoMode={demoMode}
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
      />
    </div>
  );
}
