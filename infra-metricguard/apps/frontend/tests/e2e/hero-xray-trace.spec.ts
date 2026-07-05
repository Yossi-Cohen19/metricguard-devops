import { test, expect } from '@playwright/test';

const LANGS = ['go', 'py', 'ts'] as const;
const EXPECTED_COST_BASIS: Record<typeof LANGS[number], string> = {
  go: 'Datadog APM',
  py: 'Azure Monitor / Application Insights',
  ts: 'OpenTelemetry Metrics',
};

for (const lang of LANGS) {
  test(`hero X-Ray (${lang}) — snapshot mode renders final settled state at first paint`, async ({ page }) => {
    await page.goto(`/?lang=${lang}&snapshot=true`);

    const tab = page.getByRole('tab', { selected: true });
    await expect(tab).toBeVisible();

    await expect(page.getByTestId('hero-xray-critical-badge')).toBeVisible();

    const cost = page.getByTestId('hero-xray-cost');
    await expect(cost).toBeVisible();
    await expect(cost).toHaveText(EXPECTED_COST_BASIS[lang]);

    await expect(page.getByTestId('xray-trace-connector')).toHaveCount(0);
  });
}

test('hero X-Ray (go) — keeps cost-basis copy stable in the live page', async ({ page }) => {
  await page.goto('/?lang=go');
  const cost = page.getByTestId('hero-xray-cost');
  await expect(cost).toHaveText(EXPECTED_COST_BASIS.go, { timeout: 3000 });
});

test('hero X-Ray (go) — tab switch replays the trace', async ({ page }) => {
  await page.goto('/?lang=go');
  const cost = page.getByTestId('hero-xray-cost');
  await expect(cost).toHaveText(EXPECTED_COST_BASIS.go, { timeout: 3000 });

  await page.getByRole('tab', { name: /python|py/i }).click();
  await expect(cost).toHaveText(EXPECTED_COST_BASIS.py, { timeout: 3000 });
});

test('hero X-Ray (go) — mobile single-column renders cost-basis copy', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?lang=go');
  const cost = page.getByTestId('hero-xray-cost');
  await expect(cost).toHaveText(EXPECTED_COST_BASIS.go, { timeout: 3000 });
  await expect(page.getByTestId('hero-xray-critical-badge')).toBeVisible();
});

test('hero X-Ray (go) — mobile snapshot mode renders final state at first paint', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?lang=go&snapshot=true');
  await expect(page.getByTestId('hero-xray-cost')).toHaveText(EXPECTED_COST_BASIS.go);
  await expect(page.getByTestId('xray-trace-connector')).toHaveCount(0);
});
