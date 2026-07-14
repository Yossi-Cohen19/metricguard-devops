import Link from 'next/link';
import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  CREDIT_BASE_PRICE,
  ENTERPRISE_MONTHLY_USD,
} from '@/lib/pricing';
import { SpotlightCard } from '@/components/landing/spotlight-card.client';

interface CardBullet { text: string; }

// 2026-06-09 — pricing cards rewritten:
// - BillingToggle removed: the monthly/annual toggle was display-only (no
//   STRIPE_PRICE_ENTERPRISE_ANNUAL SKU wired into checkout), so surfacing it
//   leaked an honesty failure analogous to the Team-size slider on the ROI
//   calculator. Restore it the day the annual SKU ships.
// - Enterprise card de-emphasises the price — the giant clamp(56–96px) price
//   block is replaced by a value-first headline ("Unlimited CI/CD scans /
//   Every PR, every repo") with the monthly list price as supporting text.
// - Credits card keeps its base-price anchor — that is the canonical per-scan
//   number the rest of the site indexes on.

const CREDITS_BULLETS: CardBullet[] = [
  { text: 'The same scanning engines used by Enterprise' },
  { text: 'GitHub Action, changed-file scans, policies, and fail-on gates' },
  { text: 'JSON, SARIF, JUnit, and optional dashboard upload' },
  { text: 'Executive report and compliance evidence file' },
  { text: 'Credits never expire' },
];

const ENTERPRISE_BULLETS: CardBullet[] = [
  { text: 'Unlimited scans and dashboard uploads' },
  { text: 'Staged-file scans and generated pull-request comment files' },
  { text: 'Live Cardinality Feedback with explicitly enabled providers' },
  { text: 'Offline and private deployment controls by arrangement' },
  { text: 'Support terms defined in your Enterprise agreement' },
];

export function PricingCards() {
  return (
    <div className="grid gap-6 md:grid-cols-2 md:gap-8">
      {/* Credits */}
      <SpotlightCard className="rounded-2xl">
      <article
        data-testid="pricing-card-payg"
        className={cn(
          'flex h-full flex-col rounded-2xl border border-border bg-card p-8',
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
            One credit covers one completed scan. Buy credits when you need them; no subscription.
          </p>
        </header>

        <ul className="mb-8 space-y-3 text-sm">
          {CREDITS_BULLETS.map((b) => (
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
      </SpotlightCard>

      {/* Enterprise — value-first headline, price demoted to supporting text */}
      <SpotlightCard className="rounded-2xl">
      <article
        data-testid="pricing-card-enterprise"
        className={cn(
          'flex h-full flex-col rounded-2xl border bg-card p-8 relative',
          'border-emerald-400/40 glow-md',
        )}
      >
        <div className="absolute -top-3 left-6 rounded-full border border-emerald-400/40 bg-emerald-500/15 px-3 py-1 text-xs font-semibold uppercase tracking-wider text-emerald-200">
          For CI/CD at scale
        </div>
        <header className="mb-6">
          <p className="text-sm font-medium uppercase tracking-wider text-muted-foreground">Enterprise</p>
          <h3 className="mt-3 text-3xl font-semibold leading-tight tracking-tight text-foreground md:text-4xl">
            Unlimited CI/CD scans.
            <br />
            Every PR, every repo.
          </h3>
          <p className="mt-3 text-sm text-muted-foreground">
            <span
              data-testid="tier-enterprise-price"
              className="font-mono text-base tabular-nums text-foreground"
            >
              ${ENTERPRISE_MONTHLY_USD}
            </span>
            <span className="ml-1">/ month list price · billed monthly via Stripe</span>
          </p>
          <p className="mt-1 text-xs text-muted-foreground/80">
            On-prem, air-gap, or volume above 50 credits?{' '}
            <a
              href="mailto:contact@metricguard.io?subject=MetricGuard%20Enterprise"
              className="text-emerald-200 underline underline-offset-4 hover:text-emerald-100"
            >
              Email sales
            </a>
            .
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

        <Link
          data-testid="enterprise-cta-buy"
          href="/sign-up?plan=enterprise"
          className="mt-auto inline-flex items-center justify-center rounded-lg bg-emerald-500 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-emerald-400"
        >
          Buy Enterprise
        </Link>
      </article>
      </SpotlightCard>
    </div>
  );
}
