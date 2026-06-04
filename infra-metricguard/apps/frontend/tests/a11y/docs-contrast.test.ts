/**
 * Task 5.12 / GAP 6 — /docs page must pass WCAG AA color-contrast.
 *
 * This is a Playwright test, not vitest. It runs in `npm run test:a11y`
 * against a live dev server; it is intentionally NOT picked up by the
 * default vitest sweep (file lives under tests/a11y/ which Playwright
 * targets exclusively).
 */
import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test('/docs body text passes WCAG AA contrast', async ({ page }) => {
  await page.goto('/docs');
  const results = await new AxeBuilder({ page }).withTags(['wcag2aa']).analyze();
  const contrast = results.violations.filter((v) => v.id === 'color-contrast');
  expect(contrast).toEqual([]);
});
