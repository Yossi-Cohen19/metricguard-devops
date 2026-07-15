import { test, expect, type Page } from '@playwright/test';

const ROUTES = ['/overview', '/findings', '/teams', '/policies', '/credits', '/cost-hotspot'];
const BUDGETS = { lcp: 1800, inp: 150, cls: 0.05 } as const;

async function collectVitals(page: Page): Promise<{ lcp: number; inp: number; cls: number }> {
  return page.evaluate(
    () =>
      new Promise<{ lcp: number; inp: number; cls: number }>((resolve) => {
        const out = { lcp: 0, inp: 0, cls: 0 };
        try {
          new PerformanceObserver((list) => {
            const entries = list.getEntries() as PerformanceEntry[];
            const last = entries[entries.length - 1] as PerformanceEntry & { startTime: number };
            if (last) out.lcp = last.startTime;
          }).observe({ type: 'largest-contentful-paint', buffered: true });
        } catch {}
        try {
          new PerformanceObserver((list) => {
            for (const e of list.getEntries() as Array<PerformanceEntry & { value: number; hadRecentInput: boolean }>) {
              if (!e.hadRecentInput) out.cls += e.value;
            }
          }).observe({ type: 'layout-shift', buffered: true });
        } catch {}
        try {
          new PerformanceObserver((list) => {
            for (const e of list.getEntries() as Array<PerformanceEntry & { duration: number; interactionId?: number }>) {
              if (e.interactionId && e.duration > out.inp) out.inp = e.duration;
            }
          }).observe({ type: 'event', buffered: true, durationThreshold: 16 } as PerformanceObserverInit);
        } catch {}
        setTimeout(() => resolve(out), 2500);
      }),
  );
}

test('web-vitals budget — /', async ({ page }) => {
  await page.goto('/', { waitUntil: 'networkidle' });
  const vitalsPromise = collectVitals(page);
  await page.getByRole('tab', { name: 'Python', exact: true }).click();
  const v = await vitalsPromise;
  test.info().annotations.push({
    type: 'vitals',
    description: `/ → LCP=${v.lcp.toFixed(0)}ms INP=${v.inp.toFixed(0)}ms CLS=${v.cls.toFixed(3)}`,
  });
  expect(v.lcp, 'LCP on /').toBeLessThanOrEqual(BUDGETS.lcp);
  expect(v.inp, 'INP on /').toBeLessThanOrEqual(BUDGETS.inp);
  expect(v.cls, 'CLS on /').toBeLessThanOrEqual(BUDGETS.cls);
});

for (const route of ROUTES) {
  test(`web-vitals budget — ${route}`, async ({ page }) => {
    await page.goto(route, { waitUntil: 'networkidle' });
    await page.click('body').catch(() => {});
    const v = await collectVitals(page);
    test.info().annotations.push({ type: 'vitals', description: `${route} → LCP=${v.lcp.toFixed(0)}ms INP=${v.inp.toFixed(0)}ms CLS=${v.cls.toFixed(3)}` });
    expect(v.lcp, `LCP on ${route}`).toBeLessThanOrEqual(BUDGETS.lcp);
    expect(v.inp, `INP on ${route}`).toBeLessThanOrEqual(BUDGETS.inp);
    expect(v.cls, `CLS on ${route}`).toBeLessThanOrEqual(BUDGETS.cls);
  });
}
