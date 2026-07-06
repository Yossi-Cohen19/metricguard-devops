import { test, expect } from '@playwright/test';

/**
 * Pricing page monthly-only contract.
 *
 * Annual checkout is intentionally hidden until a real annual Stripe SKU is
 * wired. The visible card prices must match the live 2026-07-06 Stripe ladder.
 */
test.describe('/pricing — monthly-only live prices', () => {
  test('Enterprise price shows $750 / month', async ({ page }) => {
    await page.goto('/pricing');

    const enterprisePrice = page.getByTestId('tier-enterprise-price');
    await expect(enterprisePrice).toHaveText('$750');
  });

  test('does not render Monthly / Annual controls before annual checkout exists', async ({ page }) => {
    await page.goto('/pricing');

    await expect(page.getByRole('button', { name: /^Annual$/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Monthly$/ })).toHaveCount(0);
  });

  test('PAYG per-scan price stays at $25', async ({ page }) => {
    await page.goto('/pricing');

    const paygPrice = page.getByTestId('tier-payg-price');
    await expect(paygPrice).toHaveText('$25');
  });
});
