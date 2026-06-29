import { expect, test } from '@playwright/test';

test.describe('pre-launch route decisions', () => {
  test('/demo redirects to the public preview surface', async ({ page }) => {
    await page.goto('/demo');

    await expect(page).toHaveURL(/\/preview$/);
  });

  test('/preview/hero exposes the fixture-backed OG target', async ({ page }) => {
    await page.goto('/preview/hero?demo=1');

    await expect(page.locator('[data-hero-ready="true"]')).toBeVisible();
    await expect(page.getByTestId('hero-region')).toBeVisible();
    await expect(page.getByTestId('hero-demo-data-ribbon')).toHaveText('DEMO DATA');
  });

  test('/api/vitals accepts valid RUM beacons and rejects malformed input', async ({ request }) => {
    const accepted = await request.post('/api/vitals', {
      data: {
        name: 'LCP',
        value: 1234,
        rating: 'good',
        delta: 1234,
        id: 'pw-route-decision-lcp',
        navigationType: 'navigate',
        href: '/pricing',
        ts: Date.now(),
      },
    });
    expect(accepted.status()).toBe(204);
    expect(await accepted.text()).toBe('');

    const rejected = await request.post('/api/vitals', {
      data: { name: 'unsupported', value: 1, delta: 1, id: 'bad' },
    });
    expect(rejected.status()).toBe(400);
  });
});
