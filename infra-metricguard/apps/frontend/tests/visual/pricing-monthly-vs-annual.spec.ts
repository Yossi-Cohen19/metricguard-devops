import { test, expect } from '@playwright/test';

/**
 * Visual pin: Enterprise card shows the live monthly-only price.
 *
 * Annual checkout is hidden until a real annual Stripe SKU exists. Snapshot
 * tolerance is generous because surrounding chrome (glow ring, fonts) is
 * unrelated and may shift across browsers.
 */
test.describe('/pricing — Enterprise card monthly price visual pin', () => {
  test('Monthly-only state shows $750 / month', async ({ page }) => {
    await page.goto('/pricing');
    const enterpriseCard = page.getByTestId('pricing-card-enterprise');
    await expect(enterpriseCard.getByTestId('tier-enterprise-price')).toHaveText('$750');
    await expect(enterpriseCard).toHaveScreenshot('enterprise-card-monthly.png', {
      maxDiffPixelRatio: 0.04,
    });
  });
});
