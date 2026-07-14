import { test, expect } from '@playwright/test';

const LANGS = ['go', 'py', 'ts'] as const;
const EXPECTED_COST_BASIS: Record<typeof LANGS[number], string> = {
  go: 'Datadog APM',
  py: 'Azure Monitor / Application Insights',
  ts: 'OpenTelemetry Metrics',
};

type FirstPaintProbe = {
  outcomeOpacity: string;
  outcomeVisibility: string;
  impactOpacity: string;
  impactVisibility: string;
  annotationOpacity: string;
  annotationTransform: string;
  pulseAnimation: string;
};

async function installFirstPaintProbe(page: import('@playwright/test').Page) {
  await page.addInitScript(() => {
    const state = window as typeof window & { __xrayFirstPaint?: FirstPaintProbe };
    const observer = new MutationObserver(() => {
      if (state.__xrayFirstPaint) return;
      const outcome = document.querySelector<HTMLElement>('[data-testid="xray-annotation-outcome"]');
      const impact = document.querySelector<HTMLElement>('[data-testid="xray-annotation-impact"]');
      const annotation = document.querySelector<HTMLElement>('[aria-label="Finding annotation"]');
      const pulse = document.querySelector<HTMLElement>('[data-testid="xray-highlight-line"] span[aria-hidden]');
      if (!outcome || !impact || !annotation || !pulse) return;
      requestAnimationFrame(() => {
        const outcomeStyle = getComputedStyle(outcome);
        const impactStyle = getComputedStyle(impact);
        const annotationStyle = getComputedStyle(annotation);
        state.__xrayFirstPaint = {
          outcomeOpacity: outcomeStyle.opacity,
          outcomeVisibility: outcomeStyle.visibility,
          impactOpacity: impactStyle.opacity,
          impactVisibility: impactStyle.visibility,
          annotationOpacity: annotationStyle.opacity,
          annotationTransform: annotationStyle.transform,
          pulseAnimation: getComputedStyle(pulse).animationName,
        };
        observer.disconnect();
      });
    });
    observer.observe(document, { childList: true, subtree: true });
  });
}

for (const lang of LANGS) {
  test(`hero X-Ray (${lang}) — snapshot mode renders final settled state at first paint`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await installFirstPaintProbe(page);
    await page.goto(`/?lang=${lang}&snapshot=true`);

    await expect.poll(() => page.evaluate(() =>
      (window as typeof window & { __xrayFirstPaint?: FirstPaintProbe }).__xrayFirstPaint,
    )).toEqual({
      outcomeOpacity: '1',
      outcomeVisibility: 'visible',
      impactOpacity: '1',
      impactVisibility: 'visible',
      annotationOpacity: '1',
      annotationTransform: 'none',
      pulseAnimation: 'none',
    });

    const tab = page.getByRole('tab', { selected: true });
    await expect(tab).toBeVisible();

    await expect(page.getByTestId('hero-xray-critical-badge')).toBeVisible();
    await expect(page.getByTestId('xray-desktop-outcome')).toBeVisible();
    await expect(page.getByTestId('xray-desktop-outcome')).toHaveCSS('visibility', 'visible');
    await expect(page.getByTestId('xray-desktop-outcome')).toHaveCSS('opacity', '1');
    await expect(page.getByTestId('xray-annotation-outcome')).toHaveAttribute(
      'data-revealed',
      'true',
    );
    await expect(page.getByTestId('xray-annotation-impact')).toHaveAttribute(
      'data-revealed',
      'true',
    );
    await expect(page.getByTestId('xray-annotation-outcome')).toHaveCSS(
      'transition-duration',
      '0s',
    );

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
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/?lang=go');
  const annotation = page.getByLabel('Finding annotation');
  const cost = annotation.getByTestId('hero-xray-cost');
  await expect(cost).toHaveText(EXPECTED_COST_BASIS.go, { timeout: 3000 });

  const outcome = annotation.getByTestId('xray-annotation-outcome');
  const impact = annotation.getByTestId('xray-annotation-impact');
  const desktopOutcome = page.getByTestId('xray-desktop-outcome');
  const pulse = page.getByTestId('xray-highlight-line').locator('span[aria-hidden]').first();
  await expect(outcome).toHaveAttribute('data-trace-state', 'cost_counted', { timeout: 5000 });

  const traceStart = new Date('2026-07-15T00:00:00Z');
  await page.clock.install({ time: traceStart });
  await page.clock.pauseAt(traceStart);
  await page.getByRole('tab', { name: /python|py/i }).click();
  await expect(cost).toHaveText(EXPECTED_COST_BASIS.py, { timeout: 3000 });
  await page.clock.runFor(200);
  await expect(outcome).toHaveAttribute('data-trace-state', 'pulse_source');
  await expect(outcome).toHaveCSS('visibility', 'hidden');
  await expect(outcome).toHaveCSS('opacity', '0');
  await expect(impact).toHaveCSS('visibility', 'hidden');
  await expect(impact).toHaveCSS('opacity', '0');
  await expect(desktopOutcome).toHaveCSS('visibility', 'hidden');
  await expect(desktopOutcome).toHaveCSS('opacity', '0');
  await expect(pulse).not.toHaveCSS('animation-name', 'none');

  await page.clock.runFor(2500);
  await expect(outcome).toHaveAttribute('data-trace-state', 'critical_lit');
  await expect(outcome).toHaveCSS('visibility', 'visible');
  await expect(outcome).toHaveCSS('opacity', '1');
  await expect(impact).toHaveCSS('visibility', 'hidden');
  await expect(impact).toHaveCSS('opacity', '0');
  await expect(desktopOutcome).toHaveCSS('visibility', 'visible');
  await expect(desktopOutcome).toHaveCSS('opacity', '1');

  await page.clock.runFor(420);
  await expect(outcome).toHaveAttribute('data-trace-state', 'cost_counted');
  await expect(impact).toHaveCSS('visibility', 'visible');
  await expect(impact).toHaveCSS('opacity', '1');
  await expect(pulse).toHaveCSS('animation-name', 'none');
});

test('hero X-Ray (go) — mobile single-column renders its concise proof summary', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?lang=go');
  await page.getByTestId('hero-xray').scrollIntoViewIfNeeded();
  await expect(page.getByTestId('xray-mobile-summary')).toBeVisible();
  await expect(page.getByTestId('xray-mobile-outcome')).toBeVisible();
  await expect(page.getByTestId('xray-desktop-outcome')).toBeHidden();
  await expect(page.getByTestId('xray-mobile-outcome')).toHaveText('CRITICAL · UNBOUNDED');
  await expect(page.getByTestId('xray-mobile-proof')).toContainText('Static trace · MG-GO-372');
  await expect(page.getByTestId('xray-rail-proof')).toHaveCount(0);
  await expect(page.getByTestId('hero-xray-critical-badge')).toBeHidden();
});

test('hero X-Ray (go) — mobile snapshot mode renders final state at first paint', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?lang=go&snapshot=true');
  await expect(page.getByTestId('xray-mobile-outcome')).toBeVisible();
  await expect(page.getByTestId('xray-mobile-verdict-card')).toBeVisible();
  await expect(page.getByTestId('xray-mobile-outcome')).toHaveText('CRITICAL · UNBOUNDED');
  await expect(page.getByTestId('xray-trace-connector')).toHaveCount(0);
});
