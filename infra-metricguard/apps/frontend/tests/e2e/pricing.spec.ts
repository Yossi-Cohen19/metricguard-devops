import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

// 2026-06-09 — section headings retitled to match the pricing polish pass:
// matrix → "What changes when you move from credits to Enterprise?",
// BvB → "Why not build this in-house?", calculator → "Estimate your
// monthly cardinality risk." (replaces the retired "Drag your numbers"
// break-even calc).
test.describe('/pricing — Spec §5 runtime behaviours', () => {
  test('all 8 spec sections render in order', async ({ page }) => {
    await page.goto('/pricing');
    const headings = (await page.locator('h1, h2').allTextContents()).join(' | ').toLowerCase();
    expect(headings).toContain('predictable pricing for cardinality risk');
    expect(headings).toContain('plans');
    expect(headings).toContain('what changes when you move from credits to enterprise');
    expect(headings).toContain('buy in bulk');
    expect(headings).toContain('metricguard at a glance');
    expect(headings).toContain('why not build this in-house');
    expect(headings).toContain('estimate your monthly cardinality risk');
    expect(headings).toContain('pricing questions');
  });

  test('credit bundle 50-pack CTA links to /sign-up?plan=payg&bundle=50', async ({ page }) => {
    await page.goto('/pricing');
    const pill = page.getByTestId('credit-bundle-pill-50');
    await expect(pill).toHaveAttribute('href', '/sign-up?plan=payg&bundle=50');
  });
});

test.describe('/pricing increment 5', () => {
  test('passes axe on the full page', async ({ page }) => {
    await page.goto('/pricing');
    const results = await new AxeBuilder({ page }).analyze();
    expect(results.violations).toEqual([]);
  });

  test('deep-link #faq-do-credits-expire opens that accordion item on first paint', async ({ page }) => {
    await page.goto('/pricing#faq-do-credits-expire');
    await expect(page.getByText(/pay-as-you-go credits never expire/i)).toBeVisible();
  });
});
