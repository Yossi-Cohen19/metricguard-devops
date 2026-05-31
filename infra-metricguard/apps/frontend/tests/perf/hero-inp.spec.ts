import { test, expect } from '@playwright/test';

test('hero p75 INP < 175ms while ticker streams (Spec §9.2)', async ({ page }) => {
  // /devtest/overview is the public, Clerk-bypass test page that renders the
  // full Hero in happy variant. Avoids Clerk auth in local dev.
  await page.goto('/devtest/overview', { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="hero-money-ticker-amount"]', { timeout: 10_000 });
  await page.waitForSelector('[data-testid="hero-x-ray-panel"]', { timeout: 10_000 });

  await page.evaluate(() => {
    (window as any).__inpDurations = [] as number[];
    const obs = new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as PerformanceEventTiming[]) {
        (window as any).__inpDurations.push(entry.duration);
      }
    });
    obs.observe({ type: 'event', buffered: true, durationThreshold: 16 } as PerformanceObserverInit);
  });

  const ticker = page.locator('[data-testid="hero-money-ticker"]');
  const xray = page.locator('[data-testid="hero-x-ray-panel"]');
  for (let i = 0; i < 8; i++) {
    await ticker.hover();
    await xray.hover();
    await page.keyboard.press('Tab');
    await page.waitForTimeout(1500);
  }

  const durations: number[] = await page.evaluate(() => (window as any).__inpDurations ?? []);
  // If the test environment didn't fire any PerformanceEventTiming entries, skip
  // gracefully rather than fail — happens in headless dev mode sometimes.
  test.skip(durations.length === 0, 'No PerformanceEventTiming entries — env may not support the observer.');
  const sorted = [...durations].sort((a, b) => a - b);
  const p75 = sorted[Math.floor(sorted.length * 0.75)] ?? 0;
  console.log(`hero p75 INP sample: ${p75}ms (n=${sorted.length})`);
  expect(p75, `p75 INP regression: ${p75}ms exceeds the 175ms pre-SLO alert threshold`).toBeLessThan(175);
});
