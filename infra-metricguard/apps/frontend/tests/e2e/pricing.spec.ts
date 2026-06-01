import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test.describe('/pricing increment 5', () => {
  test('passes axe on the full page', async ({ page }) => {
    await page.goto('/pricing');
    const results = await new AxeBuilder({ page }).analyze();
    expect(results.violations).toEqual([]);
  });

  test('uses --mg-danger-glow exactly once (rationed) after dragging past break-even', async ({ page }) => {
    await page.goto('/pricing');
    const reposSlider = page.getByRole('slider', { name: /repos/i });
    await reposSlider.focus();
    await page.keyboard.press('End');
    const scansSlider = page.getByRole('slider', { name: /scans per pr/i });
    await scansSlider.focus();
    await page.keyboard.press('End');
    const glowing = await page.locator('.roi-breakeven-glow').count();
    expect(glowing).toBe(1);
    await expect(page.getByRole('link', { name: /switch to enterprise/i })).toBeVisible();
  });

  test('deep-link #faq-credits-expire opens that accordion item on first paint', async ({ page }) => {
    await page.goto('/pricing#faq-credits-expire');
    await expect(page.getByText(/credits purchased on PAYG never expire/i)).toBeVisible();
  });
});
