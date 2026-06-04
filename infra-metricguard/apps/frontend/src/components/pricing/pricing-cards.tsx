'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  CREDIT_BASE_PRICE,
  ENTERPRISE_MONTHLY_USD,
  annualMonthly,
} from '@/lib/pricing';
import { BillingToggle, type Billing } from './billing-toggle.client';

interface CardBullet { text: string; }

const PAYG_BULLETS: CardBullet[] = [
  { text: 'Per scan, no subscription' },
  { text: 'Credits never expire' },
  { text: 'All 22 languages + SSA' },
  { text: 'SARIF + JUnit + dashboard' },
  { text: 'Volume bundles down to $32/scan' },
];

const ENTERPRISE_BULLETS: CardBullet[] = [
  { text: 'Unlimited scans' },
  { text: 'Live Cardinality Feedback (LCFL)' },
  { text: 'Compliance evidence bundle' },
  { text: 'Executive report + shared Slack' },
  { text: 'On-prem / air-gap option' },
  { text: 'Next-business-day SLA' },
];

export function PricingCards() {
  const [billing, setBilling] = useState<Billing>('monthly');
  const enterprisePrice =
    billing === 'annual' ? annualMonthly(ENTERPRISE_MONTHLY_USD) : ENTERPRISE_MONTHLY_USD;
  const enterprisePeriodLabel =
    billing === 'annual' ? '/ month, billed annually' : '/ month';

  return (
    <div className="flex flex-col gap-6 md:gap-8">
      {/* Task 5.8 — toggle wired directly to the cards so prices recompute. */}
      <div className="flex justify-center md:justify-start">
        <BillingToggle value={billing} onChange={setBilling} />
      </div>

      <div className="grid gap-6 md:grid-cols-2 md:gap-8">
        {/* PAYG */}
        <article
          data-testid="pricing-card-payg"
          className={cn(
            'flex flex-col rounded-2xl border border-border bg-card p-8',
            'transition-colors hover:border-foreground/20',
          )}
        >
          <header className="mb-6">
            <p className="text-sm font-medium uppercase tracking-wider text-muted-foreground">Pay as you go</p>
            <div className="mt-3 flex items-baseline gap-2">
              <span
                data-testid="tier-payg-price"
                className="text-[clamp(56px,8vw,96px)] font-extrabold leading-none tracking-tighter tabular-nums"
              >
                ${CREDIT_BASE_PRICE}
              </span>
              <span className="text-lg text-muted-foreground">/ scan</span>
            </div>
            <p className="mt-2 text-sm text-muted-foreground">One scan = one CLI run on one repo.</p>
          </header>

          <ul className="mb-8 space-y-3 text-sm">
            {PAYG_BULLETS.map((b) => (
              <li key={b.text} className="flex items-start gap-2">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-[color:var(--mg-ok)]" aria-hidden />
                <span>{b.text}</span>
              </li>
            ))}
          </ul>

          <Link
            href="/sign-up?plan=payg"
            className="mt-auto inline-flex items-center justify-center rounded-lg border border-border bg-background px-4 py-2.5 text-sm font-medium transition-colors hover:bg-muted"
          >
            Buy a scan
          </Link>
        </article>

        {/* Enterprise */}
        <article
          data-testid="pricing-card-enterprise"
          className={cn(
            'flex flex-col rounded-2xl border bg-card p-8 relative',
            'border-[color:var(--mg-danger)]/40 glow-md',
          )}
        >
          <div className="absolute -top-3 left-6 rounded-full bg-[color:var(--mg-danger)] px-3 py-1 text-xs font-semibold uppercase tracking-wider text-white">
            Most popular
          </div>
          <header className="mb-6">
            <p className="text-sm font-medium uppercase tracking-wider text-muted-foreground">Enterprise</p>
            <div className="mt-3 flex items-baseline gap-2">
              <span
                data-testid="tier-enterprise-price"
                className="text-[clamp(56px,8vw,96px)] font-extrabold leading-none tracking-tighter tabular-nums"
              >
                ${enterprisePrice}
              </span>
              <span className="text-lg text-muted-foreground">{enterprisePeriodLabel}</span>
            </div>
            <p className="mt-2 text-sm text-muted-foreground">Every PR, every repo, every team.</p>
          </header>

          <ul className="mb-8 space-y-3 text-sm">
            {ENTERPRISE_BULLETS.map((b) => (
              <li key={b.text} className="flex items-start gap-2">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-[color:var(--mg-ok)]" aria-hidden />
                <span>{b.text}</span>
              </li>
            ))}
          </ul>

          <Link
            href="mailto:sales@metricguard.io?subject=MetricGuard%20Enterprise"
            className="mt-auto inline-flex items-center justify-center rounded-lg bg-[color:var(--mg-danger)] px-4 py-2.5 text-sm font-medium text-white transition-opacity hover:opacity-90"
          >
            Talk to sales
          </Link>
        </article>
      </div>
    </div>
  );
}
