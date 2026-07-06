import type { Metadata } from 'next';
import Link from 'next/link';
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
import { IMPACT_EXAMPLE, formatUsd } from '@/lib/impact-methodology';
import { CREDIT_BASE_PRICE } from '@/lib/pricing';

export const metadata: Metadata = buildMarketingMetadata('pricing');

export default function PricingPage() {
  return (
    <div className="mx-auto max-w-6xl px-6 pt-16 pb-16 md:pt-24 md:pb-24">
      <PricingJsonLd />

      <header className="mb-20 md:mb-32">
        {/* 2026-06-09 — editorial eyebrow recolored to the emerald design
            language used in the hero / capabilities; red kicker was reserved
            for cost-risk semantics elsewhere on the page. */}
        <div className="mb-6 flex items-center gap-3">
          <span
            aria-hidden
            className="inline-block h-[2px] w-12 bg-emerald-400"
          />
          <p className="text-xs font-medium uppercase tracking-[0.18em] text-muted-foreground">
            Two paid paths. Same scanner.
          </p>
        </div>
        <h1 className="font-extrabold leading-[1.05] tracking-tighter text-[clamp(48px,6vw,84px)]">
          Predictable pricing for cardinality risk.
        </h1>
        <p className="mt-6 max-w-3xl text-[clamp(18px,1.6vw,22px)] text-muted-foreground">
          Start with credits for local CLI scans. Move to Enterprise when every
          PR, repo, and team needs automated gates, live telemetry validation,
          and audit-ready evidence.
        </p>
        <p className="mt-4 inline-flex items-center gap-2 rounded-full border border-emerald-400/30 bg-emerald-400/10 px-3 py-1 text-xs font-medium text-emerald-200">
          <span aria-hidden>·</span>
          {`One $${CREDIT_BASE_PRICE} scan can flag ${IMPACT_EXAMPLE.cardinality.toLocaleString()} \`${IMPACT_EXAMPLE.label}\` values x $${IMPACT_EXAMPLE.unitPriceUsd.toFixed(2)}/series/mo = ${formatUsd(IMPACT_EXAMPLE.monthlyCostUsd)}/mo.`}
          <Link href={IMPACT_EXAMPLE.methodologyHref} className="underline-offset-4 hover:underline">
            Methodology
          </Link>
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
        <div className="mb-8 max-w-3xl">
          <h2 id="matrix-heading" className="text-3xl font-semibold tracking-tight md:text-4xl">
            What changes when you move from credits to Enterprise?
          </h2>
          <p className="mt-3 text-sm text-muted-foreground md:text-base">
            Same scanner. Credits are on-demand CLI scans; Enterprise adds
            automation, live telemetry validation, compliance evidence, and
            private deployment options.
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

      {/* Section 6 — cardinality-risk calculator (2026-06-09: replaced the
          break-even repos × scans-per-PR × engineers surface; the Enterprise
          anchor no longer drives the section). */}
      <RoiCalculator />
      <PricingFaq items={PRICING_FAQ} />
      <EnterpriseContactCta />
    </div>
  );
}
