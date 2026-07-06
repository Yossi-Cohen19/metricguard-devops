import { test, expect } from '@playwright/test';

test.describe('See it run', () => {
  test('snapshot mode starts collapsed and expands the completed scene', async ({ page }) => {
    await page.goto('/?snapshot=true');
    const toggle = page.getByRole('button', { name: 'Click here to see the scanner in action' });
    await expect(toggle).toBeVisible();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByTestId('see-it-run')).toHaveCount(0);
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const scene = page.getByTestId('see-it-run');
    await expect(scene).toBeVisible();
    await expect(scene).toContainText('Active Engines');
    await expect(scene).toContainText('BLOCKED');
    await expect(scene).toContainText('$244,660/mo');
    await page.screenshot({ path: 'test-results/see-it-run-desktop.png', fullPage: true });
  });

  test('mobile legibility', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/?snapshot=true');
    await page.getByRole('button', { name: 'Click here to see the scanner in action' }).click();
    await expect(page.getByTestId('see-it-run')).toBeVisible();
    await page.screenshot({ path: 'test-results/see-it-run-mobile.png', fullPage: true });
  });
});
