import { test, expect } from './fixtures/clerk-test';
import AxeBuilder from '@axe-core/playwright';

test.describe('Cost Hotspot Treemap — a11y', () => {
  test.beforeEach(async ({ page, hasClerkCreds }) => {
    if (!hasClerkCreds) {
      test.skip(true, 'No CLERK_SECRET_KEY in env — a11y gate skipped (expected in local dev).');
    }
    await page.goto('/cost-hotspot');
    await page.waitForSelector('[role="button"][data-repository]', { timeout: 10_000 });
  });

  test('has no detectable WCAG 2.1 AA violations', async ({ page }) => {
    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([]);
  });

  test('sr-only mirror table row count equals visible rect count', async ({ page }) => {
    const rectCount = await page.locator('[role="button"][data-repository]').count();
    const srRowCount = await page.locator('.sr-only table tbody tr').count();
    expect(srRowCount).toBe(rectCount);
    expect(rectCount).toBeGreaterThan(0);
  });

  test('Enter on a focused rect navigates to /findings?repository=<repo>', async ({ page }) => {
    const first = page.locator('[role="button"][data-repository]').first();
    const repo = await first.getAttribute('data-repository');
    expect(repo).not.toBeNull();
    await first.focus();
    await page.keyboard.press('Enter');
    await page.waitForURL((u) => u.pathname === '/findings' && u.search.includes(`repository=${encodeURIComponent(repo!)}`));
  });

  test('Space on a focused rect also activates (Spec §10 risk #7)', async ({ page }) => {
    const first = page.locator('[role="button"][data-repository]').first();
    const repo = await first.getAttribute('data-repository');
    await first.focus();
    await page.keyboard.press('Space');
    await page.waitForURL((u) => u.pathname === '/findings' && u.search.includes(`repository=${encodeURIComponent(repo!)}`));
  });

  test('ArrowRight moves the roving tabindex to the next rect', async ({ page }) => {
    const buttons = page.locator('[role="button"][data-repository]');
    await buttons.nth(0).focus();
    await page.keyboard.press('ArrowRight');
    await expect(buttons.nth(1)).toHaveAttribute('tabindex', '0');
    await expect(buttons.nth(0)).toHaveAttribute('tabindex', '-1');
  });
});
