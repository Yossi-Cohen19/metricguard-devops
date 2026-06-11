"use client";

import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Card, CardContent } from '@/components/ui/card';
import { estimateRunway, formatRunwayLabel } from '@/lib/credits/runway';
import { DURATION, EASE } from '@/lib/motion';
import { Wallet, AlertCircle, Activity, Gauge, ShieldCheck } from 'lucide-react';

export interface CreditsHeroProps {
  available: number;
  reserved: number;
  scans30d: number;
}

export function CreditsHero({ available, reserved, scans30d }: CreditsHeroProps) {
  const total = Math.max(available + reserved, 1);
  const availablePct = (available / total) * 100;
  const reservedPct = 100 - availablePct;
  const runway = estimateRunway({ availableCredits: available, scans30d });
  const reduce = useReducedMotion();
  return (
    <Card className="overflow-hidden border-primary/20 bg-card/70">
      <CardContent className="grid gap-6 p-6 lg:grid-cols-[1.05fr_1.15fr] lg:items-stretch">
        <div className="flex min-h-[260px] flex-col justify-between rounded-lg border border-border bg-background/50 p-5">
          <div>
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Wallet aria-hidden="true" className="h-4 w-4" />
                <span>Credit operations</span>
              </div>
              <span className="rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider text-primary">
                Pay-as-you-go
              </span>
            </div>
            <p
              data-testid="credits-hero-available"
              data-motion-keyed="true"
              data-motion-key={String(available)}
              className="mt-5 text-6xl font-bold leading-none tracking-tight tabular-nums"
            >
              {/*
                Plan 4 Inc 10 Task 6 — Coupon redemption shared-layout slide.
                AnimatePresence mode="popLayout" + motion.span keyed by the
                available value drives an old→new tabular-nums slide on
                successful coupon redemption (CreditsBalanceShell's
                setAvailable(newBalance) re-renders this with the new value).
                Reduced-motion users get an opacity-only crossfade.
              */}
              <AnimatePresence mode="popLayout" initial={false}>
                <motion.span
                  key={available}
                  initial={reduce ? false : { opacity: 0, y: 16 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={reduce ? { opacity: 0 } : { opacity: 0, y: -16 }}
                  transition={{ duration: reduce ? 0.00001 : DURATION.base, ease: EASE.outQuart }}
                  className="inline-block tabular-nums"
                >
                  {available.toLocaleString('en-US')}
                </motion.span>
              </AnimatePresence>
            </p>
            <p className="mt-1 text-sm text-muted-foreground">credits available for full-engine scans</p>
          </div>

          <div className="mt-6">
            <div className="mb-1.5 flex justify-between text-xs tabular-nums text-muted-foreground">
              <span>{available} available</span>
              {reserved > 0 && <span>{reserved} reserved</span>}
            </div>
            <div className="flex h-3 w-full overflow-hidden rounded-full border border-border">
              <div
                data-testid="credits-hero-bar-available"
                className="h-full bg-mg-info"
                style={{ width: `${availablePct}%` }}
                aria-hidden="true"
              />
              {reserved > 0 && (
                <div
                  data-testid="credits-hero-bar-reserved"
                  className="h-full bg-mg-warn"
                  style={{ width: `${reservedPct}%` }}
                  aria-hidden="true"
                />
              )}
            </div>
            {reserved > 0 && (
              <button
                type="button"
                aria-controls="reservations-drawer"
                data-credits-open-reservations
                className="mt-3 inline-flex items-center gap-1.5 rounded-md border border-mg-warn/40 px-2 py-1 text-xs text-mg-warn transition-colors hover:bg-mg-warn/10"
              >
                <AlertCircle aria-hidden="true" className="h-3 w-3" />
                {reserved} reserved (in-flight scans) — review
              </button>
            )}
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-1">
          <div className="rounded-lg border border-border bg-background/50 p-4">
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm font-semibold">Runway forecast</p>
              <Gauge aria-hidden="true" className="h-4 w-4 text-muted-foreground" />
            </div>
            {runway.sufficient ? (
              <p
                data-testid="credits-hero-runway"
                className="mt-2 text-sm font-medium tabular-nums"
              >
                {formatRunwayLabel(runway)}
              </p>
            ) : scans30d === 0 ? (
              <p
                data-testid="credits-hero-empty-runway"
                className="mt-2 text-sm text-muted-foreground"
              >
                Run your first scan to see your runway estimate.
              </p>
            ) : (
              <p className="mt-2 text-sm text-muted-foreground">
                Needs 5 scans in 30 days to calculate a stable runway.
              </p>
            )}
          </div>

          <div className="rounded-lg border border-border bg-background/50 p-4">
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm font-semibold">Scan velocity</p>
              <Activity aria-hidden="true" className="h-4 w-4 text-muted-foreground" />
            </div>
            <p className="mt-2 font-mono text-xl font-semibold tabular-nums">
              {scans30d.toLocaleString('en-US')} / 30d
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Purchase planning follows actual uploaded scan cadence.
            </p>
          </div>

          <div className="rounded-lg border border-border bg-background/50 p-4">
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm font-semibold">Coverage</p>
              <ShieldCheck aria-hidden="true" className="h-4 w-4 text-muted-foreground" />
            </div>
            <p className="mt-2 font-mono text-xl font-semibold tabular-nums">
              All engines
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Each credit runs every MetricGuard language, DFA, and SSA engine.
            </p>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
