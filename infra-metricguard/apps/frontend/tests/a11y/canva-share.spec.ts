import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test.describe('Canva share surfaces a11y', () => {
  test('Quick Wins row exposes 3 Share actions with accessible names', async ({ page }) => {
    await page.goto('/overview');
    const row = page.getByTestId('quick-win-row').first();
    await expect(row.getByRole('button', { name: /download png/i })).toBeVisible();
    await expect(row.getByRole('button', { name: /edit in canva/i })).toBeVisible();
    await expect(row.getByRole('button', { name: /copy share link/i })).toBeVisible();
  });

  test('CanvaShareDialog passes axe with no serious/critical violations', async ({ page }) => {
    await page.goto('/overview');
    await page.getByRole('button', { name: /share to canva/i }).first().click();
    await expect(page.getByRole('dialog')).toBeVisible();
    const results = await new AxeBuilder({ page }).include('[role=dialog]').analyze();
    const serious = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    expect(serious).toEqual([]);
  });

  test('Footer Canva CTA has Export Deck button visible at /overview', async ({ page }) => {
    await page.goto('/overview');
    await expect(page.getByRole('button', { name: /export deck/i })).toBeVisible();
  });
});
