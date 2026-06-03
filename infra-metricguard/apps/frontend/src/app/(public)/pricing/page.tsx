import type { Metadata } from 'next';
import { PricingCards } from '@/components/pricing/pricing-cards';
import { FeatureMatrix } from '@/components/pricing/feature-matrix';
import { FeatureMatrixSticky } from '@/components/pricing/feature-matrix-sticky.client';
import { BillingToggle } from '@/components/pricing/billing-toggle.client';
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

const ANNUAL_SKU_AVAILABLE = false; // flip to env-driven once STRIPE_PRICE_ENTERPRISE_ANNUAL ships

export const metadata: Metadata = buildMarketingMetadata('pricing');

export default function PricingPage() {
  return (
    <main className="mx-auto max-w-6xl px-6 py-16 md:py-24">
      <PricingJsonLd />

      <header className="mb-12 md:mb-16">
        <h1 className="font-extrabold leading-[1.05] tracking-tighter text-[clamp(48px,6vw,84px)]">
          Pricing
        </h1>
        <p className="mt-4 text-[clamp(20px,2vw,24px)] text-muted-foreground">
          $50 catches what $47,000 misses.
        </p>
        <div className="mt-8">
          <BillingToggle annualSkuAvailable={ANNUAL_SKU_AVAILABLE} />
        </div>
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
