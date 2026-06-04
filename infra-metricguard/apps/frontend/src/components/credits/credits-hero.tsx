"use client";

import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Card, CardContent } from '@/components/ui/card';
import { estimateRunway, formatRunwayLabel } from '@/lib/credits/runway';
import { DURATION, EASE } from '@/lib/motion';
import { Wallet, AlertCircle } from 'lucide-react';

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
    <Card>
      <CardContent className="pt-6 pb-6 flex flex-col lg:flex-row gap-6 lg:items-end">
        <div className="flex-1">
          <div className="flex items-center gap-2 text-sm text-muted-foreground mb-2">
            <Wallet aria-hidden="true" className="h-4 w-4" />
            <span>Wallet</span>
          </div>
          <p
            data-testid="credits-hero-available"
            data-motion-keyed="true"
            data-motion-key={String(available)}
            className="text-6xl font-bold tracking-tight tabular-nums leading-none"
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
          <p className="text-sm text-muted-foreground mt-1">credits available</p>
          {runway.sufficient ? (
            <p
              data-testid="credits-hero-runway"
              className="text-xs text-muted-foreground mt-3"
            >
              {formatRunwayLabel(runway)}
            </p>
          ) : scans30d === 0 ? (
            <p
              data-testid="credits-hero-empty-runway"
              className="text-xs text-muted-foreground mt-3"
            >
              Run your first scan to see your runway estimate.
            </p>
          ) : null}
        </div>
        <div className="flex-1 lg:max-w-sm w-full">
          <div className="flex justify-between text-xs text-muted-foreground mb-1.5 tabular-nums">
            <span>{available} available</span>
            {reserved > 0 && <span>{reserved} reserved</span>}
          </div>
          <div className="flex h-3 w-full rounded-full overflow-hidden border border-border">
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
              className="mt-3 inline-flex items-center gap-1.5 text-xs px-2 py-1 rounded-md border border-mg-warn/40 text-mg-warn hover:bg-mg-warn/10 transition-colors"
            >
              <AlertCircle aria-hidden="true" className="h-3 w-3" />
              {reserved} reserved (in-flight scans) — review
            </button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
