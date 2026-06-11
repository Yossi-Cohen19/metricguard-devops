import { Suspense } from 'react';
import {
  loadAboveFold,
  loadLedger,
  loadReservations,
  loadAutoRefill,
  isDemoMode,
} from './_data';
import { BundleLadder } from '@/components/credits/bundle-ladder';
import { LedgerTable } from '@/components/credits/ledger-table.client';
import { AutoRefillToggle } from '@/components/credits/auto-refill-toggle.client';
import { CreditsBalanceShell } from '@/components/credits/credits-balance-shell.client';
import { ServiceUnavailable } from '@/components/dashboard/service-unavailable';
import { PageH1 } from '@/components/dashboard/page-h1';

// Plan 2 Inc 5 Task 5.12 — Credits RSC shell with Suspense islands.
//
// Spec 2 §7.2(f): three below-the-fold Suspense islands (HeroIsland,
// AutoRefillIsland, LedgerIsland) each with a section-shaped skeleton
// sized to the final island so CLS stays at 0. No Clerk-session or
// next/headers reads live above the first Suspense boundary (silent PPR
// downgrade guard pinned by tests/app/credits-page.test.tsx) — the only
// non-suspended server lookup is isDemoMode(), which delegates to
// _data.ts and is serialized into client props.
//
// Island composition (rendered indirectly through CreditsBalanceShell):
//   <CreditsHero /> — pure presentational, receives initial balance.
//   <CouponRedeemForm /> — driven by the shell's setAvailable + confetti.
//   <ReservationsDrawer /> — opened by clicks on the hero's reserved chip.
// Top-level islands rendered directly here:
//   <BundleLadder /> — RSC pricing grid (Task 5.6).
//   <LedgerTable /> — client island for sort + CSV export (Task 5.10).
//   <AutoRefillToggle /> — client island for the auto-refill switch.

// Section-shaped skeletons — same heights as the final islands so CLS = 0.
function HeroSkeleton() {
  return (
    <div className="rounded-xl border border-border bg-card p-6 h-[224px] animate-pulse" />
  );
}
function LedgerSkeleton() {
  return (
    <div className="rounded-lg border border-border bg-card h-[320px] animate-pulse" />
  );
}
function AutoRefillSkeleton() {
  return (
    <div className="rounded-xl border border-border bg-card h-[124px] animate-pulse" />
  );
}

async function HeroIsland({ demoMode }: { demoMode: boolean }) {
  // Audit batch rank=30 — outage discriminator. When loadAboveFold's
  // kind is 'unavailable' we render the outage placeholder rather than
  // pretending the wallet has balance:0 (which silently misrepresents
  // paying customers' state during transient API errors).
  const initial = await loadAboveFold();
  if (initial.kind === 'unavailable') {
    return <ServiceUnavailable surface="Credits" />;
  }
  const reservations = await loadReservations();
  return (
    <CreditsBalanceShell
      initialAvailable={initial.balance.available}
      initialReserved={initial.balance.reserved}
      scans30d={initial.scans30d}
      reservations={reservations}
      demoMode={demoMode}
    />
  );
}

async function LedgerIsland({ demoMode }: { demoMode: boolean }) {
  const ledger = await loadLedger();
  return <LedgerTable input={ledger} demoMode={demoMode} />;
}

async function AutoRefillIsland() {
  const [auto, above] = await Promise.all([
    loadAutoRefill(),
    loadAboveFold(),
  ]);
  // Audit batch rank=30 — when loadAboveFold is unavailable we cannot
  // truthfully claim "no prior purchase" (would suppress the upsell);
  // default to true so the toggle stays accessible. The HeroIsland's
  // ServiceUnavailable banner above already communicates the outage.
  const hasPriorPurchase = above.kind === 'ok' ? above.hasPriorPurchase : true;
  return (
    <AutoRefillToggle
      initial={auto}
      hasPriorPurchase={hasPriorPurchase}
    />
  );
}

export default async function CreditsPage() {
  // Demo-mode read does NOT live inside any Suspense boundary — it is the
  // single non-suspended server lookup so client islands inherit a stable
  // demoMode bool serialized into props. Going through isDemoMode() in
  // _data.ts (which delegates to the Task 4.8 helper) keeps the source-of-
  // truth swap Inc 6 will land in one place.
  const demoMode = await isDemoMode();
  return (
    <div className="mx-auto max-w-7xl px-4 py-12 space-y-10 sm:px-6 lg:px-8">
      <header className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="space-y-2">
        {/* Plan 4 Phase 3 Inc 13 Task 13.9 — cross-page H1 icon-prefix rule. */}
          <PageH1
            icon="credits"
            className="flex items-center gap-2 text-5xl font-bold tracking-tighter"
          >
            Credits
          </PageH1>
          <p className="max-w-2xl text-base text-muted-foreground">
            Manage scan runway, in-flight reservations, coupon credits, and the
            ledger behind every CI/CD gate.
          </p>
        </div>
        <div className="rounded-lg border border-border bg-card/60 px-4 py-3">
          <p className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
            Enterprise breakeven
          </p>
          <p className="mt-1 text-sm text-foreground">
            Sustained CI gates usually beat bundles once scanning becomes daily.
          </p>
        </div>
      </header>

      <Suspense fallback={<HeroSkeleton />}>
        <HeroIsland demoMode={demoMode} />
      </Suspense>

      <BundleLadder />

      <Suspense fallback={<AutoRefillSkeleton />}>
        <AutoRefillIsland />
      </Suspense>

      <Suspense fallback={<LedgerSkeleton />}>
        <LedgerIsland demoMode={demoMode} />
      </Suspense>
    </div>
  );
}
