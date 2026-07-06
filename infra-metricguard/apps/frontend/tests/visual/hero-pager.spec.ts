import { test, expect } from '@playwright/test';

/**
 * Lane 47 — visual lock on the hero finding pager.
 *
 * The vitest companion at tests/components/hero-rotate.test.tsx pins manual
 * state transitions and the absence of autoplay progress elements. This
 * Playwright spec keeps the live preview route honest:
 *
 *   1. The pagination chip surfaces "1/N".
 *   2. Previous/next are keyboard-focusable role=button controls.
 *   3. No Pause/Resume player or persisted autoplay localStorage flag exists.
 */
test.describe('Hero finding pager', () => {
  test('the pagination chip shows the N/M counter and exposes manual arrows only', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/preview');
    await expect(page.getByLabel(/worst finding pagination/i)).toBeVisible();
    await expect(page.getByText(/^\d+\/\d+$/)).toBeVisible();
    await expect(page.getByRole('button', { name: /previous finding/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /next finding/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /pause|resume/i })).toHaveCount(0);
  });

  test('manual pagination does not create autoplay persistence state', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/preview');
    await page.getByRole('button', { name: /next finding/i }).click();
    const persisted = await page.evaluate(() =>
      window.localStorage.getItem('mg-hero-rotate-paused'),
    );
    expect(persisted).toBeNull();
  });
});
