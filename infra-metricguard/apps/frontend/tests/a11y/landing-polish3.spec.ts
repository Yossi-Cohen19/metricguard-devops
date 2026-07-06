import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test.describe('Landing polish 3 changed areas', () => {
  test('hero xray, see-it-run, and platform coverage have zero axe violations', async ({ page }) => {
    await page.goto('/?snapshot=true');
    await page.getByRole('button', { name: 'Click here to see the scanner in action' }).click();

    await expect(page.getByTestId('hero-xray')).toBeVisible();
    await expect(page.getByTestId('see-it-run')).toBeVisible();
    await expect(page.getByTestId('platform-coverage-band')).toBeVisible();

    const results = await new AxeBuilder({ page })
      .include('[data-testid="hero-xray"]')
      .include('[data-testid="see-it-run-section"]')
      .include('[data-testid="platform-coverage-band"]')
      .analyze();

    expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([]);
  });
});
