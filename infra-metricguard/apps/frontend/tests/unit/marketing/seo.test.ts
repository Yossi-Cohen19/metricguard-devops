import { describe, it, expect } from 'vitest';
import { buildMarketingMetadata, MARKETING_SEO, SITE_ORIGIN } from '@/lib/marketing/seo';

describe('marketing SEO contract', () => {
  it('SITE_ORIGIN matches the canonical production host', () => {
    expect(SITE_ORIGIN).toBe('https://dashboard.metricguard.io');
  });

  it('defines locked title + description + canonical + ogImage for all 4 pages', () => {
    for (const route of ['landing', 'pricing', 'faq', 'docs'] as const) {
      const entry = MARKETING_SEO[route];
      expect(entry.title.length).toBeGreaterThan(10);
      expect(entry.title.length).toBeLessThanOrEqual(70);
      expect(entry.description.length).toBeGreaterThan(40);
      expect(entry.description.length).toBeLessThanOrEqual(160);
      expect(entry.canonical).toMatch(new RegExp('^' + SITE_ORIGIN));
      expect(entry.ogImage).toBe(`/api/og?route=${route}`);
    }
  });

  it('buildMarketingMetadata wires title + description + openGraph.images + canonical', () => {
    const meta = buildMarketingMetadata('pricing');
    expect(meta.title).toBe(MARKETING_SEO.pricing.title);
    expect(meta.description).toBe(MARKETING_SEO.pricing.description);
    expect(meta.alternates?.canonical).toBe(MARKETING_SEO.pricing.canonical);
    expect(meta.openGraph?.images).toBeDefined();
    const imgs = meta.openGraph!.images as Array<{ url: string }>;
    expect(imgs[0].url).toContain('/api/og?route=pricing');
  });
});
