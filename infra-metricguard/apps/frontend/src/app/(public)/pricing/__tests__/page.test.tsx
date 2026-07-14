import { describe, it, expect } from 'vitest';
import { metadata } from '../page';
import { PricingJsonLd } from '../json-ld';
import { render } from '@testing-library/react';
import { SITE_NAV_LINKS } from '@/components/shared/nav-links';
import { SITE_ORIGIN } from '@/lib/marketing/seo';

describe('/pricing metadata + SEO chrome', () => {
  it('title + description match the SEO architecture table (spec §9)', () => {
    expect(metadata.title).toBe('MetricGuard Pricing | $25 Credits or $750/mo Enterprise');
    expect(typeof metadata.description).toBe('string');
    expect((metadata.description as string).length).toBeLessThanOrEqual(160);
  });

  it('canonical url is exactly SITE_ORIGIN/pricing', () => {
    expect(metadata.alternates?.canonical).toBe(`${SITE_ORIGIN}/pricing`);
  });

  it('openGraph image points at /api/og?route=pricing', () => {
    const images = metadata.openGraph?.images;
    const first = Array.isArray(images) ? images[0] : images;
    const url = typeof first === 'string' ? first : (first as { url: string })?.url;
    expect(url).toContain('/api/og?route=pricing');
  });

  it('PricingJsonLd emits a Product + 2 Offer JSON-LD block', () => {
    const { container } = render(<PricingJsonLd />);
    const script = container.querySelector('script[type="application/ld+json"]');
    expect(script).not.toBeNull();
    const json = JSON.parse(script!.textContent || '{}');
    expect(json['@type']).toBe('Product');
    expect(Array.isArray(json.offers)).toBe(true);
    expect(json.offers).toHaveLength(2);
    const prices = json.offers.map((o: { price: string }) => o.price).sort();
    expect(prices).toEqual(['25', '750']);
    expect(json.offers.map((o: { name: string }) => o.name)).toEqual(['Credits', 'Enterprise']);
  });

  it('nav-links exposes Pricing -> /pricing (no longer the anchor /#pricing)', () => {
    const pricing = SITE_NAV_LINKS.find((l) => l.label === 'Pricing');
    expect(pricing?.href).toBe('/pricing');
  });
});
