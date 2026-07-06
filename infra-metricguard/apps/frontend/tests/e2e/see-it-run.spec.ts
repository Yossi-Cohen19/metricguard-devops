import { test, expect } from '@playwright/test';

test.describe('See it run', () => {
  test('snapshot mode expands, hides, and expands the completed scene again', async ({ page }) => {
    await page.goto('/?snapshot=true');
    const toggle = page.getByRole('button', { name: 'Click here to see the scanner in action' });
    await expect(toggle).toBeVisible();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByTestId('see-it-run')).toHaveCount(0);
    await toggle.click();
    await expect(page.getByRole('button', { name: 'Hide' })).toHaveAttribute('aria-expanded', 'true');
    const scene = page.getByTestId('see-it-run');
    await expect(scene).toBeVisible();
    await expect(scene).toContainText('Active Engines');
    await expect(scene).toContainText('BLOCKED');
    await expect(scene).toContainText('$244,660/mo');

    const hide = page.getByRole('button', { name: 'Hide' });
    await expect(hide).toHaveAttribute('aria-expanded', 'true');
    const scrollBeforeHide = await page.evaluate(() => window.scrollY);
    await hide.click();
    await expect(page.getByRole('button', { name: 'Click here to see the scanner in action' })).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByTestId('see-it-run')).toHaveCount(0);
    const scrollAfterHide = await page.evaluate(() => window.scrollY);
    expect(Math.abs(scrollAfterHide - scrollBeforeHide)).toBeLessThanOrEqual(8);

    await page.getByRole('button', { name: 'Click here to see the scanner in action' }).click();
    await expect(page.getByRole('button', { name: 'Hide' })).toBeVisible();
    await expect(page.getByTestId('see-it-run')).toBeVisible();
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
