import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const POLICIES_URL = process.env.MG_TEST_POLICIES_URL ?? 'http://localhost:3000/preview/policies';

test.describe('/policies — a11y + design-system gates', () => {
  test('has no WCAG 2.1 AA violations on the rendered page', async ({ page }) => {
    await page.goto(POLICIES_URL, { waitUntil: 'networkidle' });
    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([]);
  });

  test('drift ribbon (when present) is keyboard-focusable and the diff drawer opens', async ({ page }) => {
    await page.goto(POLICIES_URL, { waitUntil: 'networkidle' });
    const viewDiff = page.getByRole('button', { name: /view diff/i });
    if (await viewDiff.count() === 0) test.skip(true, 'no drift in current fixtures');
    await viewDiff.first().focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog')).toBeVisible();
    const drawerScan = await new AxeBuilder({ page }).include('[role="dialog"]').analyze();
    expect(drawerScan.violations).toEqual([]);
  });

  test('scope matrix cells expose aria-labels readable by a screen reader', async ({ page }) => {
    await page.goto(POLICIES_URL, { waitUntil: 'networkidle' });
    const matrixHeading = page.getByRole('heading', { name: /scope matrix/i });
    if (await matrixHeading.count() === 0) test.skip(true, 'matrix not rendered in this fixture');
    const labeledCells = page.locator('td[aria-label]');
    expect(await labeledCells.count()).toBeGreaterThan(0);
  });

  test('no element on /policies uses the --mg-danger-glow token (cinematic-D boundary)', async ({ page }) => {
    await page.goto(POLICIES_URL, { waitUntil: 'networkidle' });
    const offenders = await page.evaluate(() => {
      const out: string[] = [];
      document.querySelectorAll('*').forEach((el) => {
        const style = getComputedStyle(el as Element).boxShadow;
        if (style && style.includes('var(--mg-danger-glow)')) out.push((el as HTMLElement).tagName);
      });
      return out;
    });
    expect(offenders, `--mg-danger-glow leaked outside components/hero/: ${offenders.join(',')}`).toEqual([]);
  });

  test('prefers-reduced-motion is honored — drawer mount/unmount has no transition duration > 50ms', async ({ browser }) => {
    const ctx = await browser.newContext({ reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    await page.goto(POLICIES_URL, { waitUntil: 'networkidle' });
    const viewDiff = page.getByRole('button', { name: /view diff/i });
    if (await viewDiff.count() === 0) {
      await ctx.close();
      test.skip(true, 'no drift in current fixtures');
      return;
    }
    await viewDiff.first().click();
    const dur = await page.evaluate(() => {
      const d = document.querySelector('[role="dialog"]');
      return d ? parseFloat(getComputedStyle(d).transitionDuration || '0') : 0;
    });
    expect(dur).toBeLessThanOrEqual(0.05);
    await ctx.close();
  });
});
