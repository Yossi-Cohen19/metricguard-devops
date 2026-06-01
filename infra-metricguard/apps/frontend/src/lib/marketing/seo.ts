import type { Metadata } from 'next';
import { CREDIT_BASE_PRICE, ENTERPRISE_MONTHLY_USD } from '@/lib/pricing';
import { SHARED_TRUST_NUMBERS } from '@/lib/marketing/trust-numbers';

export const SITE_ORIGIN = 'https://dashboard.metricguard.io';

export type MarketingRoute = 'landing' | 'pricing' | 'faq' | 'docs';

export interface MarketingSeoEntry {
  title: string;
  description: string;
  canonical: string;
  ogImage: string;
}

/**
 * Per-page SEO contract — title (<=70 chars), description (<=160 chars),
 * canonical URL, and OG image route. Single source of truth referenced by
 * each (public)/* page's generateMetadata + the JSON-LD blocks added in
 * Task 7. Values are pulled from Spec 3 §9.
 */
export const MARKETING_SEO: Record<MarketingRoute, MarketingSeoEntry> = {
  landing: {
    title: 'MetricGuard — Stop Denial of Wallet Before Production',
    description:
      `MetricGuard finds unbounded values bound to metric labels across ${SHARED_TRUST_NUMBERS.languages} languages, before they crash Prometheus or run up a Datadog overage.`,
    canonical: `${SITE_ORIGIN}/`,
    ogImage: '/api/og?route=landing',
  },
  pricing: {
    title: `Pricing — MetricGuard | $${CREDIT_BASE_PRICE}/scan PAYG or $${ENTERPRISE_MONTHLY_USD}/mo Enterprise`,
    // $32 volume-bundle floor stays literal — it's computed from CREDIT_BUNDLES
    // and interpolating it here would require importing the full bundles array.
    description:
      `Transparent pricing for MetricGuard's cardinality scanner. PAYG from $${CREDIT_BASE_PRICE}/scan with volume bundles down to $32, or Enterprise unlimited $${ENTERPRISE_MONTHLY_USD}/mo.`,
    canonical: `${SITE_ORIGIN}/pricing`,
    ogImage: '/api/og?route=pricing',
  },
  faq: {
    title: 'FAQ — MetricGuard',
    description:
      "Answers to the top questions developers and engineering leaders ask about MetricGuard's cardinality scanner.",
    canonical: `${SITE_ORIGIN}/faq`,
    ogImage: '/api/og?route=faq',
  },
  docs: {
    title: 'MetricGuard CLI Documentation — Cardinality Scanner Reference',
    description:
      'MetricGuard CLI reference: install, scan flags, output formats, CI/CD integration, suppression, configuration, troubleshooting.',
    canonical: `${SITE_ORIGIN}/docs`,
    ogImage: '/api/og?route=docs',
  },
};

/** Build a Next.js Metadata object for a marketing page. */
export function buildMarketingMetadata(route: MarketingRoute): Metadata {
  const entry = MARKETING_SEO[route];
  const ogImageUrl = `${SITE_ORIGIN}${entry.ogImage}`;
  return {
    title: entry.title,
    description: entry.description,
    alternates: { canonical: entry.canonical },
    openGraph: {
      title: entry.title,
      description: entry.description,
      url: entry.canonical,
      siteName: 'MetricGuard',
      type: 'website',
      images: [{ url: ogImageUrl, width: 1200, height: 630, alt: entry.title }],
    },
    twitter: {
      card: 'summary_large_image',
      title: entry.title,
      description: entry.description,
      images: [ogImageUrl],
    },
  };
}
