import { CREDIT_BASE_PRICE, ENTERPRISE_MONTHLY_USD } from '@/lib/pricing';
import { SITE_ORIGIN } from '@/lib/marketing/seo';

export function PricingJsonLd() {
  const data = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: 'MetricGuard',
    description:
      "Enterprise shift-left FinOps and observability scanner. Detects metric cardinality explosions before they crash Prometheus or run up a Datadog overage.",
    brand: { '@type': 'Brand', name: 'MetricGuard' },
    offers: [
      {
        '@type': 'Offer',
        name: 'Pay as you go',
        price: String(CREDIT_BASE_PRICE),
        priceCurrency: 'USD',
        url: `${SITE_ORIGIN}/pricing`,
        availability: 'https://schema.org/InStock',
        priceSpecification: {
          '@type': 'UnitPriceSpecification',
          price: CREDIT_BASE_PRICE,
          priceCurrency: 'USD',
          unitText: 'per scan',
        },
      },
      {
        '@type': 'Offer',
        name: 'Enterprise',
        price: String(ENTERPRISE_MONTHLY_USD),
        priceCurrency: 'USD',
        url: `${SITE_ORIGIN}/pricing`,
        availability: 'https://schema.org/InStock',
        priceSpecification: {
          '@type': 'UnitPriceSpecification',
          price: ENTERPRISE_MONTHLY_USD,
          priceCurrency: 'USD',
          billingDuration: 'P1M',
          unitText: 'per month',
        },
      },
    ],
  };
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data) }}
    />
  );
}
