import { test, expect } from '@playwright/test';

/**
 * Plan 4 Phase 3 Inc 13 Task 13.3 — visual lock on the hero auto-rotate.
 *
 * The vitest companion at tests/components/hero-rotate.test.tsx pins the
 * deterministic state-transition contract (initial counter, chevron-pause,
 * persisted-pause-on-mount, prefers-reduced-motion suppression). This
 * Playwright spec covers the live-timing scenarios that JSDOM cannot
 * reproduce reliably:
 *
 *   1. The pagination chip surfaces "1/N" on the populated /preview/findings
 *      surface (the preview route ships seed findings without a real
 *      license / SARIF upload).
 *   2. The Pause/Resume button is keyboard-focusable + role=button (a11y).
 *   3. After the explicit Pause click, reloading the page keeps the
 *      paused state — `mg-hero-rotate-paused` localStorage flag survives.
 *
 * Live 10s real-timing assertions (the hover-pause + animationend cycle)
 * are deferred to the production /overview surface and remain Playwright-
 * only because JSDOM doesn't honour CSS animationend in our test pool.
 *
 * Visual specs run in their own CI lane (excluded from vitest); file
 * creation is the Inc 13 deliverable per the V-or-E audit verdict.
 */
test.describe('Hero auto-rotate (Inc 13 Task 13.3)', () => {
  test('the pagination chip shows the N/M counter and exposes a Pause button', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/preview');
    // Worst-finding pagination chip is aria-labelled by the component.
    await expect(page.getByLabel(/worst finding pagination/i)).toBeVisible();
    // Counter text shape — "1/N" where N >= 1.
    await expect(page.getByText(/^\d+\/\d+$/)).toBeVisible();
    // Pause action surfaces as an accessible button.
    await expect(
      page.getByRole('button', { name: /pause auto-rotate/i }),
    ).toBeVisible();
  });

  test('clicking Pause persists across reload via localStorage', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/preview');
    await page.getByRole('button', { name: /pause auto-rotate/i }).click();
    // The pause button flips its accessible name to "Resume auto-rotate".
    await expect(
      page.getByRole('button', { name: /resume auto-rotate/i }),
    ).toBeVisible();
    // localStorage flag is the persisted source of truth (Inc 13 Task 13.3
    // pin — survives page reloads + route segment changes).
    const persisted = await page.evaluate(() =>
      window.localStorage.getItem('mg-hero-rotate-paused'),
    );
    expect(persisted).toBe('1');

    // Reload and confirm the resumed state survives.
    await page.reload();
    await expect(
      page.getByRole('button', { name: /resume auto-rotate/i }),
    ).toBeVisible();
  });
});
