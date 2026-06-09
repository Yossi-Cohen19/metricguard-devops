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

// 2026-06-09 — bullets aligned with the actual paid surface. Credits = local
// CLI scanner per-credit; Enterprise = automated CI/CD + LCFL + compliance.
const PAYG_BULLETS: CardBullet[] = [
  { text: 'All 22 languages, 22 DFA engines, and 5 SSA analyzers' },
  { text: 'Static financial impact estimates' },
  { text: 'SARIF, JSON, JUnit, and dashboard upload' },
  { text: 'Baseline suppression for existing debt' },
  { text: 'Credits never expire' },
  { text: 'Coupon credits may be offered during limited campaigns' },
];

const ENTERPRISE_BULLETS: CardBullet[] = [
  { text: 'Unlimited CLI, CI/CD, and dashboard uploads' },
  { text: 'GitHub Action, PR comments, --staged, and policy gates' },
  { text: 'Live Cardinality Feedback across opt-in vendor APIs' },
  { text: 'Executive reports and compliance evidence bundle' },
  { text: 'Private support and next-business-day SLA' },
  { text: 'On-prem, air-gap, or self-hosted by arrangement' },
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
        {/* Credits (Pay-as-you-Go) */}
        <article
          data-testid="pricing-card-payg"
          className={cn(
            'flex flex-col rounded-2xl border border-border bg-card p-8',
            'transition-colors hover:border-foreground/20',
          )}
        >
          <header className="mb-6">
            <p className="text-sm font-medium uppercase tracking-wider text-muted-foreground">Credits</p>
            <div className="mt-3 flex items-baseline gap-2">
              <span
                data-testid="tier-payg-price"
                className="text-[clamp(56px,8vw,96px)] font-extrabold leading-none tracking-tighter tabular-nums"
              >
                ${CREDIT_BASE_PRICE}
              </span>
              <span className="text-lg text-muted-foreground">/ scan</span>
            </div>
            <p className="mt-2 text-sm text-muted-foreground">
              One credit runs one full CLI scan on one repository. No subscription.
            </p>
          </header>

          <ul className="mb-8 space-y-3 text-sm">
            {PAYG_BULLETS.map((b) => (
              <li key={b.text} className="flex items-start gap-2">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" aria-hidden />
                <span>{b.text}</span>
              </li>
            ))}
          </ul>

          <Link
            href="/sign-up?plan=payg"
            className="mt-auto inline-flex items-center justify-center rounded-lg border border-border bg-background px-4 py-2.5 text-sm font-medium transition-colors hover:bg-muted"
          >
            Buy credits
          </Link>
        </article>

        {/* Enterprise */}
        <article
          data-testid="pricing-card-enterprise"
          className={cn(
            'flex flex-col rounded-2xl border bg-card p-8 relative',
            'border-emerald-400/40 glow-md',
          )}
        >
          <div className="absolute -top-3 left-6 rounded-full border border-emerald-400/40 bg-emerald-500/15 px-3 py-1 text-xs font-semibold uppercase tracking-wider text-emerald-200">
            For CI/CD at scale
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
            <p className="mt-2 text-sm text-muted-foreground">
              Unlimited scans for teams that want MetricGuard in every PR.
            </p>
          </header>

          <ul className="mb-8 space-y-3 text-sm">
            {ENTERPRISE_BULLETS.map((b) => (
              <li key={b.text} className="flex items-start gap-2">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" aria-hidden />
                <span>{b.text}</span>
              </li>
            ))}
          </ul>

          {/* Dual CTA — self-serve Buy Enterprise checkout + email sales for
              teams with on-prem / air-gap / volume above 50 credits. */}
          <div className="mt-auto flex flex-col gap-2 sm:flex-row">
            <Link
              data-testid="enterprise-cta-buy"
              href="/sign-up?plan=enterprise"
              className="inline-flex flex-1 items-center justify-center rounded-lg bg-emerald-500 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-emerald-400"
            >
              Buy Enterprise
            </Link>
            <Link
              data-testid="enterprise-cta-email"
              href="mailto:contact@metricguard.io?subject=MetricGuard%20Enterprise"
              className="inline-flex flex-1 items-center justify-center rounded-lg border border-emerald-400/40 bg-emerald-400/5 px-4 py-2.5 text-sm font-medium text-emerald-200 transition-colors hover:bg-emerald-400/10"
            >
              Email sales
            </Link>
          </div>
        </article>
      </div>
    </div>
  );
}
