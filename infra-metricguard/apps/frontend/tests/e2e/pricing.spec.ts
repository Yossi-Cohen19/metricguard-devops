import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test.describe('/pricing — Spec §5 runtime behaviours (Plan 4 Phase 1 Task 2.11)', () => {
  test('all 8 spec sections render in order', async ({ page }) => {
    await page.goto('/pricing');
    const headings = (await page.locator('h1, h2').allTextContents()).join(' | ').toLowerCase();
    expect(headings).toContain('pricing');
    expect(headings).toContain('plans');
    expect(headings).toContain('what does each tier unlock');
    expect(headings).toContain('buy in bulk');
    expect(headings).toContain('metricguard at a glance');
    expect(headings).toContain('build vs buy');
    expect(headings).toContain('drag your numbers');
    expect(headings).toContain('pricing questions');
  });

  test('credit bundle 50-pack CTA links to /sign-up?plan=payg&bundle=50', async ({ page }) => {
    await page.goto('/pricing');
    const pill = page.getByTestId('credit-bundle-pill-50');
    await expect(pill).toHaveAttribute('href', '/sign-up?plan=payg&bundle=50');
  });

  // Deferred to Phase 2:
  //  - FAQ deep-link to a Phase-2-added air-gap item (Tasks 2.7/2.8 own the data).
  //  - matrix <thead> position:sticky swap (Task 2.9 is HIGH-severity, not Phase 1).
  //  - ROI calculator default-pose roi-breakeven-glow on first paint (Task 2.4
  //    repositions the sliders past break-even on initial render).
});

test.describe('/pricing increment 5', () => {
  test('passes axe on the full page', async ({ page }) => {
    await page.goto('/pricing');
    const results = await new AxeBuilder({ page }).analyze();
    expect(results.violations).toEqual([]);
  });

  test('uses --mg-danger-glow exactly once (rationed) after dragging past break-even', async ({ page }) => {
    await page.goto('/pricing');
    const reposSlider = page.getByRole('slider', { name: /repos/i });
    await reposSlider.focus();
    await page.keyboard.press('End');
    const scansSlider = page.getByRole('slider', { name: /scans per pr/i });
    await scansSlider.focus();
    await page.keyboard.press('End');
    const glowing = await page.locator('.roi-breakeven-glow').count();
    expect(glowing).toBe(1);
    await expect(page.getByRole('link', { name: /switch to enterprise/i })).toBeVisible();
  });

  test('deep-link #faq-credits-expire opens that accordion item on first paint', async ({ page }) => {
    await page.goto('/pricing#faq-credits-expire');
    await expect(page.getByText(/credits purchased on PAYG never expire/i)).toBeVisible();
  });
});
