import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test.describe('a11y — overview charts + activity feed + quick wins', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/overview', { waitUntil: 'networkidle' });
  });

  test('FinOps Debt Timeline region has no serious violations', async ({ page }) => {
    const results = await new AxeBuilder({ page }).include('figure[aria-label*="FinOps Debt Timeline"]').analyze();
    const serious = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    expect(serious, JSON.stringify(serious, null, 2)).toEqual([]);
  });

  test('Severity Donut region has no serious violations', async ({ page }) => {
    const results = await new AxeBuilder({ page }).include('figure[aria-label*="Findings by severity"]').analyze();
    const serious = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    expect(serious, JSON.stringify(serious, null, 2)).toEqual([]);
  });

  test('Findings Trend region has no serious violations', async ({ page }) => {
    const results = await new AxeBuilder({ page }).include('figure[aria-label*="Findings trend"]').analyze();
    const serious = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    expect(serious, JSON.stringify(serious, null, 2)).toEqual([]);
  });

  test('Live Activity feed list is keyboard-reachable and labeled', async ({ page }) => {
    const live = page.locator('ul[aria-live="polite"]');
    await expect(live).toBeVisible();
    const results = await new AxeBuilder({ page }).include('ul[aria-live="polite"]').analyze();
    const serious = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    expect(serious, JSON.stringify(serious, null, 2)).toEqual([]);
  });

  test('Quick Wins list rows expose Open + Share controls with accessible names', async ({ page }) => {
    const openLinks = await page.getByRole('link', { name: /^Open$/ }).count();
    const shareButtons = await page.getByRole('button', { name: /Share .* to Canva/ }).count();
    expect(openLinks).toBeGreaterThan(0);
    expect(shareButtons).toBe(openLinks);
  });
});
