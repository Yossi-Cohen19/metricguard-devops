import type { MetadataRoute } from 'next';

const SITE_URL = 'https://metricguard.io';

export default function sitemap(): MetadataRoute.Sitemap {
  const lastModified = new Date();
  return [
    { url: `${SITE_URL}/`,                        lastModified, changeFrequency: 'weekly',  priority: 1.0 },
    { url: `${SITE_URL}/pricing`,                 lastModified, changeFrequency: 'weekly',  priority: 0.9 },
    { url: `${SITE_URL}/docs`,                    lastModified, changeFrequency: 'weekly',  priority: 0.8 },
    // Public rules reference — generated rule index findings link to (P9-DOC-013).
    { url: `${SITE_URL}/docs/rules`,              lastModified, changeFrequency: 'weekly',  priority: 0.7 },
    { url: `${SITE_URL}/faq`,                     lastModified, changeFrequency: 'monthly', priority: 0.6 },
    { url: `${SITE_URL}/terms`,                  lastModified, changeFrequency: 'monthly', priority: 0.4 },
    { url: `${SITE_URL}/privacy`,                lastModified, changeFrequency: 'monthly', priority: 0.4 },
    { url: `${SITE_URL}/subprocessors`,          lastModified, changeFrequency: 'monthly', priority: 0.4 },
    { url: `${SITE_URL}/refunds`,                lastModified, changeFrequency: 'monthly', priority: 0.4 },
    // FAQ audience-aware variants — auxiliary URLs alongside the canonical /faq.
    // Both render the same DOM with visibility:hidden on inactive blocks for SEO
    // equality per Spec 3 §6.2.
    { url: `${SITE_URL}/faq?audience=dev`,        lastModified, changeFrequency: 'monthly', priority: 0.5 },
    { url: `${SITE_URL}/faq?audience=manager`,    lastModified, changeFrequency: 'monthly', priority: 0.5 },
  ];
}
