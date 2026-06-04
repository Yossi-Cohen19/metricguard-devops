import type { Metadata } from 'next';
import { PricingCards } from '@/components/pricing/pricing-cards';
import { FeatureMatrix } from '@/components/pricing/feature-matrix';
import { FeatureMatrixSticky } from '@/components/pricing/feature-matrix-sticky.client';
import { EnterpriseCardScaleIn } from '@/components/pricing/enterprise-card-scale-in.client';
import { CreditBundlesStrip } from '@/components/pricing/credit-bundles-strip';
import { BuildVsBuy } from '@/components/pricing/build-vs-buy';
import { ProofStrip } from '@/components/landing/proof-strip';
import { buildMarketingMetadata } from '@/lib/marketing/seo';
import { PricingJsonLd } from './json-ld';
import { RoiCalculator } from '@/components/pricing/roi-calculator.client';
import { PricingFaq } from '@/components/pricing/pricing-faq.client';
import { EnterpriseContactCta } from '@/components/pricing/enterprise-contact-cta';
import { PRICING_FAQ } from '@/app/(public)/pricing/_data/pricing-faq';

export const metadata: Metadata = buildMarketingMetadata('pricing');

export default function PricingPage() {
  return (
    <main className="mx-auto max-w-6xl px-6 pt-16 pb-16 md:pt-24 md:pb-24">
      <PricingJsonLd />

      <header className="mb-20 md:mb-32">
        {/* Task 2.6 — Spec §5.1 row 1 + §5.2 editorial eyebrow.
            --mg-danger kicker + uppercase tagline above the H1. */}
        <div className="mb-6 flex items-center gap-3">
          <span
            aria-hidden
            className="inline-block h-[2px] w-12 bg-[color:var(--mg-danger)]"
          />
          <p className="text-xs font-medium uppercase tracking-[0.18em] text-muted-foreground">
            Pay for the scan. Save the incident.
          </p>
        </div>
        <h1 className="font-extrabold leading-[1.05] tracking-tighter text-[clamp(48px,6vw,84px)]">
          Pricing
        </h1>
        <p className="mt-6 text-[clamp(20px,2vw,24px)] text-muted-foreground">
          $50 catches what $47,000 misses.
        </p>
        {/* Plan 4 Phase 3 C-3: the canonical BillingToggle lives inside
            PricingCards and is wired to its Monthly/Annual state. The prior
            header-level standalone BillingToggle was visual noise. */}
      </header>

      <section aria-labelledby="pricing-cards-heading" className="mb-20 md:mb-28">
        <h2 id="pricing-cards-heading" className="sr-only">Plans</h2>
        <EnterpriseCardScaleIn>
          <PricingCards />
        </EnterpriseCardScaleIn>
      </section>

      <section aria-labelledby="matrix-heading" className="mb-20 md:mb-28">
        <div className="mb-8">
          <h2 id="matrix-heading" className="text-3xl font-semibold tracking-tight md:text-4xl">
            What does each tier unlock
          </h2>
          <p className="mt-2 text-sm text-muted-foreground">
            Same engine across all three tiers. Reporting, compliance, and live cardinality scale up with the tier.
          </p>
        </div>
        <FeatureMatrixSticky>
          <FeatureMatrix />
        </FeatureMatrixSticky>
      </section>

      {/* Section 4 — Volume credit bundles */}
      <CreditBundlesStrip />

      {/* Section 5 — Trust strip parity with landing (full content lands in Task 2.3) */}
      <section aria-labelledby="trust-strip-heading" className="mb-20 md:mb-28">
        <h2
          id="trust-strip-heading"
          className="mb-6 text-2xl font-semibold tracking-tight text-center md:text-3xl"
        >
          MetricGuard at a glance
        </h2>
        <ProofStrip />
      </section>

      {/* Section 7 — Build vs Buy */}
      <BuildVsBuy />

      {/* Section 6 — ROI calculator (kept after BvB so the $999 anchor primes break-even) */}
      <RoiCalculator />
      <PricingFaq items={PRICING_FAQ} />
      <EnterpriseContactCta />
    </main>
  );
}
