import { test, expect } from '@playwright/test';

/**
 * Plan 4 Phase 2 — Task 5.8 — Visual diff: Enterprise card price changes
 * between Monthly ($999) and Annual ($799) states.
 *
 * Two screenshots taken against the live Enterprise card; the snapshot pair
 * proves the toggle visibly mutates the rendered price string and period
 * label ("/ month" vs "/ month, billed annually"). Snapshot tolerance is
 * generous because surrounding chrome (glow ring, fonts) is unrelated and
 * may shift across browsers.
 */
test.describe('/pricing — Enterprise card: Monthly vs Annual visual diff (Task 5.8)', () => {
  test('Monthly state shows $999 / month', async ({ page }) => {
    await page.goto('/pricing');
    const enterpriseCard = page.getByTestId('pricing-card-enterprise');
    await expect(enterpriseCard.getByTestId('tier-enterprise-price')).toHaveText('$999');
    await expect(enterpriseCard).toHaveScreenshot('enterprise-card-monthly.png', {
      maxDiffPixelRatio: 0.04,
    });
  });

  test('Annual state shows $799 / month, billed annually', async ({ page }) => {
    await page.goto('/pricing');
    await page.getByRole('button', { name: /^Annual$/ }).click();
    const enterpriseCard = page.getByTestId('pricing-card-enterprise');
    await expect(enterpriseCard.getByTestId('tier-enterprise-price')).toHaveText('$799');
    await expect(enterpriseCard).toHaveScreenshot('enterprise-card-annual.png', {
      maxDiffPixelRatio: 0.04,
    });
  });
});
