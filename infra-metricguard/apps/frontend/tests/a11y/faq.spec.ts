import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test.describe('/faq audience-toggle redesign', () => {
  test('default /faq passes axe (no WCAG AA violations)', async ({ page }) => {
    await page.goto('/faq');
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([]);
  });

  test('/faq?audience=manager passes axe', async ({ page }) => {
    await page.goto('/faq?audience=manager');
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([]);
  });

  test('SEO discipline — BOTH audience blocks in DOM, inactive uses visibility:hidden NOT display:none (Spec §6.2 + risk §5)', async ({ page }) => {
    await page.goto('/faq?audience=dev');

    const devBlock = page.locator('[data-audience="developer"]');
    const mgrBlock = page.locator('[data-audience="manager"]');
    await expect(devBlock).toHaveCount(1);
    await expect(mgrBlock).toHaveCount(1);

    const mgrVis = await mgrBlock.evaluate((el) => getComputedStyle(el).visibility);
    const mgrDisplay = await mgrBlock.evaluate((el) => getComputedStyle(el).display);
    const mgrAria = await mgrBlock.getAttribute('aria-hidden');
    expect(mgrVis).toBe('hidden');
    expect(mgrDisplay).not.toBe('none');
    expect(mgrAria).toBe('true');

    const devVis = await devBlock.evaluate((el) => getComputedStyle(el).visibility);
    const devAria = await devBlock.getAttribute('aria-hidden');
    expect(devVis).toBe('visible');
    expect(devAria).toBe('false');
  });

  test('toggle click updates the URL query param AND keeps both blocks in DOM', async ({ page }) => {
    await page.goto('/faq?audience=dev');
    await page.getByRole('radio', { name: "I'm a manager" }).click();
    await expect(page).toHaveURL(/\/faq\?audience=manager$/);
    await expect(page.locator('[data-audience="developer"]')).toHaveCount(1);
    await expect(page.locator('[data-audience="manager"]')).toHaveCount(1);
    const mgrVisAfter = await page
      .locator('[data-audience="manager"]')
      .evaluate((el) => getComputedStyle(el).visibility);
    expect(mgrVisAfter).toBe('visible');
  });

  test('localStorage persistence — second visit without ?audience honors stored choice', async ({ page }) => {
    await page.goto('/faq');
    await page.getByRole('radio', { name: "I'm a manager" }).click();
    await page.goto('/faq');
    const stored = await page.evaluate(() => window.localStorage.getItem('mg-faq-audience'));
    expect(stored).toBe('manager');
    const devAria = await page.locator('[data-audience="developer"]').getAttribute('aria-hidden');
    expect(devAria).toBe('false');
  });
});
