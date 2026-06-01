import type { MetadataRoute } from 'next';
import { DOCS_RULE_PREFIXES } from '@/app/(public)/docs/_data/rule-prefixes';

const SITE_URL = 'https://dashboard.metricguard.io';

export default function sitemap(): MetadataRoute.Sitemap {
  const lastModified = new Date();
  return [
    { url: `${SITE_URL}/`,                        lastModified, changeFrequency: 'weekly',  priority: 1.0 },
    { url: `${SITE_URL}/pricing`,                 lastModified, changeFrequency: 'weekly',  priority: 0.9 },
    { url: `${SITE_URL}/docs`,                    lastModified, changeFrequency: 'weekly',  priority: 0.8 },
    { url: `${SITE_URL}/faq`,                     lastModified, changeFrequency: 'monthly', priority: 0.6 },
    // FAQ audience-aware variants — auxiliary URLs alongside the canonical /faq.
    // Both render the same DOM with visibility:hidden on inactive blocks for SEO
    // equality per Spec 3 §6.2.
    { url: `${SITE_URL}/faq?audience=dev`,        lastModified, changeFrequency: 'monthly', priority: 0.5 },
    { url: `${SITE_URL}/faq?audience=manager`,    lastModified, changeFrequency: 'monthly', priority: 0.5 },
    ...DOCS_RULE_PREFIXES.map((p) => ({
      url: `${SITE_URL}${p.href}`,
      lastModified,
      changeFrequency: 'monthly' as const,
      priority: 0.6,
    })),
  ];
}
