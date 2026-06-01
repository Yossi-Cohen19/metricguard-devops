import { SITE_ORIGIN } from '@/lib/marketing/seo';
import { SHARED_TRUST_NUMBERS } from '@/lib/marketing/trust-numbers';
import { CREDIT_BASE_PRICE, ENTERPRISE_MONTHLY_USD } from '@/lib/pricing';

/** Renders a JSON-LD <script> with XSS-safe escaping for </script> sequences. */
export function JsonLd({ data }: { data: Record<string, unknown> }) {
  // Replace any </script> in the payload so it cannot break out of the tag.
  const safe = JSON.stringify(data).replace(/<\/script/gi, '<\\/script');
  return (
    <script
      type="application/ld+json"
      // eslint-disable-next-line react/no-danger
      dangerouslySetInnerHTML={{ __html: safe }}
    />
  );
}

export function softwareApplicationLd() {
  return {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: 'MetricGuard',
    applicationCategory: 'DeveloperApplication',
    operatingSystem: 'macOS, Linux, Windows',
    description: `Shift-left FinOps scanner for metric cardinality across ${SHARED_TRUST_NUMBERS.languages} languages and 36 observability platforms. ${SHARED_TRUST_NUMBERS.precisionPercent} trap-corpus precision.`,
    url: `${SITE_ORIGIN}/`,
    offers: [
      { '@type': 'Offer', name: 'Pay-as-you-go', price: String(CREDIT_BASE_PRICE), priceCurrency: 'USD' },
      { '@type': 'Offer', name: 'Enterprise', price: String(ENTERPRISE_MONTHLY_USD), priceCurrency: 'USD' },
    ],
  } as const;
}

export function breadcrumbListLd(items: Array<{ name: string; url: string }>) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((it, idx) => ({
      '@type': 'ListItem' as const,
      position: idx + 1,
      name: it.name,
      item: it.url.startsWith('http') ? it.url : `${SITE_ORIGIN}${it.url}`,
    })),
  };
}
