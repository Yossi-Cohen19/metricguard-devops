import { test, expect } from '@playwright/test';

test('FAQ 3-way audience routes render selected lens + content', async ({ page }) => {
  await page.goto('/faq');

  const everyone = page.getByRole('radio', { name: /for everyone/i });
  await expect(everyone).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('heading', { name: /start here/i }).first()).toBeVisible();

  await page.goto('/faq?audience=developer');
  await expect(page.getByRole('radio', { name: /i.?m a developer/i })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await expect(page.getByText(/developer/i).first()).toBeVisible();

  await page.goto('/faq?audience=manager');
  await expect(page.getByRole('radio', { name: /i.?m a manager/i })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await expect(page.getByRole('heading', { name: /you're viewing: manager/i })).toBeVisible();

  await page.goto('/faq?audience=dev');
  await expect(page.getByRole('radio', { name: /i.?m a developer/i })).toHaveAttribute(
    'aria-checked',
    'true',
  );
});
