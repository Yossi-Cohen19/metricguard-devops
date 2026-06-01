import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test.describe('/pricing accessibility', () => {
  test('has no serious or critical axe violations', async ({ page }) => {
    await page.goto('/pricing');
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    const blocking = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    expect(blocking, JSON.stringify(blocking, null, 2)).toEqual([]);
  });

  test('renders exactly one H1', async ({ page }) => {
    await page.goto('/pricing');
    const h1s = await page.locator('h1').count();
    expect(h1s).toBe(1);
  });

  test('Product JSON-LD is present in the SSR HTML', async ({ request }) => {
    const res = await request.get('/pricing');
    const html = await res.text();
    expect(html).toContain('application/ld+json');
    expect(html).toMatch(/"@type"\s*:\s*"Product"/);
  });
});
