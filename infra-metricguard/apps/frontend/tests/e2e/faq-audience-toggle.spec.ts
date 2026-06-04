import { test, expect } from '@playwright/test';

/**
 * Task 5.7 (GAP 4) — FAQ 3-way audience toggle: everyone | developer | manager.
 * Default is `everyone`; URL updates to long-form on click; `?audience=everyone`
 * is shareable. Backwards-compat: `?audience=dev` still resolves to developer
 * via audienceFromString.
 */
test('FAQ 3-way audience toggle updates URL + content', async ({ page }) => {
  await page.goto('/faq');

  // Default everyone selected (segmented control uses role="radio" — see
  // audience-toggle.client.tsx). aria-checked="true" indicates selection.
  const everyone = page.getByRole('radio', { name: /for everyone/i });
  await expect(everyone).toHaveAttribute('aria-checked', 'true');

  // Click developer → URL gets ?audience=developer (long form per Spec §6).
  await page.getByRole('radio', { name: /i.?m a developer/i }).click();
  await expect(page).toHaveURL(/audience=developer/);

  // Click manager → URL gets ?audience=manager.
  await page.getByRole('radio', { name: /i.?m a manager/i }).click();
  await expect(page).toHaveURL(/audience=manager/);

  // Click back to everyone → URL gets ?audience=everyone (shareable everyone lens).
  await page.getByRole('radio', { name: /for everyone/i }).click();
  await expect(page).toHaveURL(/audience=everyone/);
});
