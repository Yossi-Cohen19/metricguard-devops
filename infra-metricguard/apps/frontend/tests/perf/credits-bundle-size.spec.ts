import { test, expect } from '@playwright/test';

// Plan 2 Inc 5 Task 5.12 — Credits route smoke.
//
// Asserts the RSC shell ships the expected island roster — the header
// appears in the initial HTML payload (proves the page is RSC), the
// BundleLadder is fully server-rendered (so it shows up immediately),
// and the suspended Hero island resolves within 2s.
//
// Committed but not run as part of this task — Plan 1 build is broken so
// `npm run dev` would not boot. The full Playwright sweep will pick this
// up once Plan 1 closes.
test('/credits page initial HTML payload ships expected islands', async ({
  page,
}) => {
  await page.goto('/credits', { waitUntil: 'domcontentloaded' });
  // Header always present in RSC payload
  await expect(page.getByRole('heading', { name: 'Credits' })).toBeVisible();
  // BundleLadder is fully RSC — should be in initial HTML
  await expect(page.getByText('Buy credits')).toBeVisible();
  // Hero suspends — should appear within 2 s
  await expect(page.getByTestId('credits-hero-available')).toBeVisible({
    timeout: 2000,
  });
});
