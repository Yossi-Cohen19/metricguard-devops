import { describe, it, expect } from 'vitest';
import { generateMetadata } from '@/app/(public)/faq/page';

async function meta(searchParams: Record<string, string | string[] | undefined>) {
  return generateMetadata({ searchParams: Promise.resolve(searchParams) });
}

describe('FAQ generateMetadata (Spec §9 SEO table)', () => {
  it('no audience param → "FAQ — MetricGuard" + canonical /faq, no alternate', async () => {
    const m = await meta({});
    expect(m.title).toBe('FAQ — MetricGuard');
    expect(m.alternates?.canonical).toBe('/faq');
    expect(m.alternates?.languages).toBeUndefined();
  });

  it('?audience=dev → "FAQ for developers — MetricGuard" + canonical still /faq', async () => {
    const m = await meta({ audience: 'dev' });
    expect(m.title).toBe('FAQ for developers — MetricGuard');
    expect(m.alternates?.canonical).toBe('/faq');
  });

  it('?audience=manager → "FAQ for engineering leaders — MetricGuard" + canonical still /faq', async () => {
    const m = await meta({ audience: 'manager' });
    expect(m.title).toBe('FAQ for engineering leaders — MetricGuard');
    expect(m.alternates?.canonical).toBe('/faq');
  });

  it('unknown audience param does NOT throw — falls back to default title', async () => {
    const m = await meta({ audience: 'buyer' });
    expect(m.title).toBe('FAQ — MetricGuard');
  });
});
