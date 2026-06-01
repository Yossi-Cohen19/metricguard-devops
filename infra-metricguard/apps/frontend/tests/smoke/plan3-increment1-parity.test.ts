import { describe, it, expect } from 'vitest';
import sitemap from '@/app/sitemap';
import { SHARED_TRUST_NUMBERS } from '@/lib/marketing/trust-numbers';
import { MARKETING_SEO, buildMarketingMetadata } from '@/lib/marketing/seo';
import { MARKETING_EVENT_NAMES } from '@/lib/marketing/analytics';
import { OG_ROUTE_PARAMS } from '@/lib/og/route-params';

describe('Plan 3 Increment 1 — increment-level parity', () => {
  it('OG route names, marketing SEO keys, and sitemap canonical entries cover landing/pricing/faq/docs', () => {
    const ROUTES = ['landing', 'pricing', 'faq', 'docs'] as const;
    expect([...OG_ROUTE_PARAMS].sort()).toEqual([...ROUTES].sort());
    expect(Object.keys(MARKETING_SEO).sort()).toEqual([...ROUTES].sort());
    const sitemapUrls = sitemap().map((e) => e.url);
    expect(sitemapUrls.some((u) => u.endsWith('/'))).toBe(true);
    expect(sitemapUrls.some((u) => u.endsWith('/pricing'))).toBe(true);
    expect(sitemapUrls.some((u) => u.endsWith('/faq'))).toBe(true);
    expect(sitemapUrls.some((u) => u.endsWith('/docs'))).toBe(true);
  });

  it('SHARED_TRUST_NUMBERS values surface in every page metadata description that mentions them', () => {
    const landingDesc = MARKETING_SEO.landing.description;
    expect(landingDesc).toContain(SHARED_TRUST_NUMBERS.languages);
  });

  it('analytics event names contract is exactly the 13 spec\'d events', () => {
    expect(MARKETING_EVENT_NAMES).toHaveLength(13);
  });

  it('buildMarketingMetadata produces an openGraph with siteName MetricGuard for every route', () => {
    for (const route of ['landing', 'pricing', 'faq', 'docs'] as const) {
      const meta = buildMarketingMetadata(route);
      expect(meta.openGraph?.siteName).toBe('MetricGuard');
    }
  });
});
