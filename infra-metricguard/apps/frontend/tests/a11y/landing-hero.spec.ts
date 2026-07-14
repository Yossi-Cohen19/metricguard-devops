import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test.describe('Landing hero — accessibility + interaction', () => {
  test('zero axe violations on /', async ({ page }) => {
    await page.goto('/');
    const results = await new AxeBuilder({ page })
      .include('section:has([role="tablist"])')
      .analyze();
    expect(results.violations).toEqual([]);
  });

  test('arrow keys navigate between language tabs and update URL', async ({ page }) => {
    await page.goto('/');
    const goTab = page.getByRole('tab', { name: /^Go$/ });
    await goTab.focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('tab', { name: /^Python$/ })).toHaveAttribute('aria-selected', 'true');
    await expect(page).toHaveURL(/[?&]lang=py(&|$)/);
  });

  test('prefers-reduced-motion disables the highlighted-line pulse animation', async ({ browser }) => {
    const ctx = await browser.newContext({ reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    await page.goto('/');
    const line = page.getByTestId('xray-highlight-line');
    const animation = await line.locator('span[aria-hidden]').first().evaluate((el) => getComputedStyle(el).animationName);
    expect(animation).toBe('none');
    await ctx.close();
  });

  test('mobile X-Ray and bottom Sheet have zero axe violations', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/?lang=go&snapshot=true&ambient=off');

    const heroResults = await new AxeBuilder({ page })
      .include('[data-testid="hero-xray"]')
      .analyze();
    expect(heroResults.violations).toEqual([]);

    await page.getByTestId('xray-mobile-why-button').click();
    await expect(page.getByRole('dialog', { name: 'Why this is risky' })).toBeVisible();
    const sheetResults = await new AxeBuilder({ page })
      .include('[data-testid="xray-mobile-sheet"]')
      .analyze();
    expect(sheetResults.violations).toEqual([]);
  });
});
