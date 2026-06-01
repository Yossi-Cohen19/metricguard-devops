import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test.describe('/docs a11y', () => {
  test('hero + three-column shell has zero serious/critical violations', async ({ page }) => {
    await page.goto('/docs');
    await page.waitForSelector('[data-docs-grid]');
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
      .analyze();
    const severe = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    expect(severe, JSON.stringify(severe, null, 2)).toEqual([]);
  });

  test('Cmd+K palette is keyboard-reachable', async ({ page }) => {
    await page.goto('/docs');
    await page.keyboard.press('Meta+K').catch(() => page.keyboard.press('Control+K'));
    const combobox = page.getByRole('combobox');
    await expect(combobox).toBeFocused();
    await page.keyboard.press('Escape');
  });

  test('the / key focuses the hero search input', async ({ page }) => {
    await page.goto('/docs');
    await page.keyboard.press('/');
    const combobox = page.getByRole('combobox');
    await expect(combobox).toBeFocused();
  });
});
