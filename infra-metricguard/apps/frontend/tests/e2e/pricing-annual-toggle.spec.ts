import { test, expect } from '@playwright/test';

/**
 * Plan 4 Phase 2 — Task 5.8 — Annual toggle recomputes prices.
 *
 * The /pricing page renders <PricingCards /> which owns a controlled
 * <BillingToggle /> with both Monthly and Annual buttons. Selecting Annual
 * recomputes the Enterprise price from $999/mo to $799/mo (20% annual
 * discount, `annualMonthly()` in `src/lib/pricing.ts`).
 */
test.describe('/pricing — Annual toggle recomputes prices (Task 5.8)', () => {
  test('Enterprise price drops from $999 to $799 when Annual is selected', async ({ page }) => {
    await page.goto('/pricing');

    const enterprisePrice = page.getByTestId('tier-enterprise-price');
    await expect(enterprisePrice).toHaveText('$999');

    await page.getByRole('button', { name: /^Annual$/ }).click();

    await expect(enterprisePrice).toHaveText('$799');
  });

  test('Enterprise price snaps back to $999 when Monthly is reselected', async ({ page }) => {
    await page.goto('/pricing');

    const enterprisePrice = page.getByTestId('tier-enterprise-price');

    await page.getByRole('button', { name: /^Annual$/ }).click();
    await expect(enterprisePrice).toHaveText('$799');

    await page.getByRole('button', { name: /^Monthly$/ }).click();
    await expect(enterprisePrice).toHaveText('$999');
  });

  test('Annual button receives aria-pressed=true after selection (a11y)', async ({ page }) => {
    await page.goto('/pricing');

    const annual = page.getByRole('button', { name: /^Annual$/ });
    await expect(annual).toHaveAttribute('aria-pressed', 'false');

    await annual.click();

    await expect(annual).toHaveAttribute('aria-pressed', 'true');
  });

  test('PAYG per-scan price stays at $50 regardless of billing period', async ({ page }) => {
    await page.goto('/pricing');

    const paygPrice = page.getByTestId('tier-payg-price');
    await expect(paygPrice).toHaveText('$50');

    await page.getByRole('button', { name: /^Annual$/ }).click();

    await expect(paygPrice).toHaveText('$50');
  });
});
