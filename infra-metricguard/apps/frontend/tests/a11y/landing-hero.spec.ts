import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test.describe('Landing hero — accessibility + interaction', () => {
  test('zero axe violations on /', async ({ page }) => {
    await page.goto('/');
    const results = await new AxeBuilder({ page })
      .include('section:has([role="tablist"])')
      .analyze();
    expect(results.violations).toEqual([]);
  });

  test('arrow keys navigate between language tabs and update URL', async ({ page }) => {
    const rscRequests: string[] = [];
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (url.searchParams.get('lang') === 'py' && url.searchParams.has('_rsc')) {
        rscRequests.push(request.url());
      }
    });
    await page.goto('/');
    const goTab = page.getByRole('tab', { name: /^Go$/ });
    await goTab.focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('tab', { name: /^Python$/ })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('tab', { name: /^Python$/ })).toBeFocused();
    await expect(page).toHaveURL(/[?&]lang=py(&|$)/);
    expect(rscRequests).toEqual([]);

    await page.reload();
    await expect(page.getByRole('tab', { name: /^Python$/ })).toHaveAttribute('aria-selected', 'true');
  });

  test('desktop More languages popup is keyboard-operable with focus restoration', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/?lang=go&snapshot=true&ambient=off');

    const trigger = page.getByRole('combobox', { name: 'More languages' });
    await trigger.focus();
    await page.keyboard.press('Enter');
    const popup = page.getByTestId('xray-more-languages-content');
    await expect(popup).toBeVisible();
    await expect(page.getByRole('option')).toHaveCount(16);

    const options = page.getByRole('option');
    const firstOption = options.first();
    const lastOption = options.last();
    const viewport = popup.locator('[data-radix-select-viewport]');
    await expect(firstOption).toBeFocused();
    await expect(firstOption).toHaveAttribute('tabindex', '0');

    await page.keyboard.press('End');
    await expect(lastOption).toBeFocused();
    await expect(lastOption).toHaveAttribute('tabindex', '0');
    await expect(firstOption).toHaveAttribute('tabindex', '-1');
    await expect.poll(() => viewport.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);

    await page.keyboard.press('Enter');
    await expect(popup).toHaveCount(0);
    await expect(trigger).toContainText('YAML');
    await expect(page).toHaveURL(/[?&]lang=yaml(&|$)/);
    await expect(trigger).toBeFocused();

    await page.keyboard.press('Enter');
    await expect(popup).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(popup).toHaveCount(0);
    await expect(trigger).toBeFocused();
  });

  for (const viewport of [
    { width: 1024, height: 768 },
    { width: 1280, height: 800 },
    { width: 1440, height: 900 },
  ]) {
    test(
      `desktop More languages popup has zero axe violations at ${viewport.width}`,
      async ({ page }) => {
        await page.setViewportSize(viewport);
        await page.goto('/?lang=go&snapshot=true&ambient=off&campaign=phase13');

        await page.getByRole('combobox', { name: 'More languages' }).click();
        const menu = page.getByTestId('xray-more-languages-content');
        await expect(menu).toBeVisible();
        const results = await new AxeBuilder({ page })
          .include('[data-testid="xray-more-languages-content"]')
          .analyze();
        expect(results.violations).toEqual([]);
      },
    );
  }

  test('prefers-reduced-motion disables the highlighted-line pulse animation', async ({ browser }) => {
    const ctx = await browser.newContext({ reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    await page.addInitScript(() => {
      const state = window as typeof window & {
        __xrayReducedFirstPaint?: {
          outcome: [string, string];
          impact: [string, string];
          annotation: [string, string];
          pulse: string;
          phase: string | undefined;
        };
      };
      const observer = new MutationObserver(() => {
        if (state.__xrayReducedFirstPaint) return;
        const hero = document.querySelector<HTMLElement>('[data-testid="hero-xray"]');
        const outcome = document.querySelector<HTMLElement>('[data-testid="xray-annotation-outcome"]');
        const impact = document.querySelector<HTMLElement>('[data-testid="xray-annotation-impact"]');
        const annotation = document.querySelector<HTMLElement>('[aria-label="Finding annotation"]');
        const pulse = document.querySelector<HTMLElement>('[data-testid="xray-highlight-line"] span[aria-hidden]');
        if (
          !hero
          || hero.dataset.motionPreferenceReady !== 'true'
          || !outcome
          || !impact
          || !annotation
          || !pulse
        ) return;
        requestAnimationFrame(() => {
          const outcomeStyle = getComputedStyle(outcome);
          const impactStyle = getComputedStyle(impact);
          const annotationStyle = getComputedStyle(annotation);
          state.__xrayReducedFirstPaint = {
            outcome: [outcomeStyle.opacity, outcomeStyle.visibility],
            impact: [impactStyle.opacity, impactStyle.visibility],
            annotation: [annotationStyle.opacity, annotationStyle.transform],
            pulse: getComputedStyle(pulse).animationName,
            phase: outcome.dataset.traceState,
          };
          observer.disconnect();
        });
      });
      observer.observe(document, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['data-motion-preference-ready'],
      });
    });
    await page.goto('/');
    await expect.poll(() => page.evaluate(() =>
      (window as typeof window & {
        __xrayReducedFirstPaint?: {
          outcome: [string, string];
          impact: [string, string];
          annotation: [string, string];
          pulse: string;
          phase: string | undefined;
        };
      }).__xrayReducedFirstPaint,
    )).toMatchObject({
      outcome: ['1', 'visible'],
      impact: ['1', 'visible'],
      pulse: 'none',
      phase: 'cost_counted',
    });
    const firstPaint = await page.evaluate(() =>
      (window as typeof window & {
        __xrayReducedFirstPaint: {
          outcome: [string, string];
          impact: [string, string];
          annotation: [string, string];
          pulse: string;
          phase: string | undefined;
        };
      }).__xrayReducedFirstPaint,
    );
    expect(firstPaint.annotation[0]).toBe('1');
    expect(['none', 'matrix(1, 0, 0, 1, 0, 0)']).toContain(firstPaint.annotation[1]);
    const line = page.getByTestId('xray-highlight-line');
    const animation = await line.locator('span[aria-hidden]').first().evaluate((el) => getComputedStyle(el).animationName);
    expect(animation).toBe('none');
    await expect(page.getByTestId('xray-annotation-outcome')).toHaveAttribute(
      'data-trace-state',
      'cost_counted',
    );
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
    await ctx.close();
  });

  test('desktop Why and Fix overlays have resolvable controls, direct activation, Escape focus restoration, and zero axe violations', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/?lang=go&snapshot=true&ambient=off');

    for (const variant of [
      {
        trigger: 'xray-why-risky-toggle',
        overlay: 'xray-overlay-why',
        name: 'Why is this risky?',
      },
      {
        trigger: 'xray-remediation-toggle',
        overlay: 'xray-overlay-fix',
        name: 'Remediation — bound the label',
      },
    ]) {
      const trigger = page.getByTestId(variant.trigger);
      await trigger.click();
      await expect(trigger).toHaveAttribute('aria-expanded', 'true');
      await expect(trigger).toHaveAttribute('aria-controls', variant.overlay);
      const dialog = page.getByRole('dialog', { name: variant.name });
      await expect(dialog).toBeVisible();
      await expect(dialog).toHaveAttribute('id', variant.overlay);

      const results = await new AxeBuilder({ page })
        .include(`[data-testid="${variant.overlay}"]`)
        .analyze();
      expect(results.violations).toEqual([]);

      await dialog.getByRole('button', { name: 'Close' }).focus();
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await expect(trigger).toBeFocused();
      await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    }
  });

  test('mobile X-Ray and bottom Sheet have zero axe violations', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/?lang=go&snapshot=true&ambient=off');

    const heroResults = await new AxeBuilder({ page })
      .include('[data-testid="hero-xray"]')
      .analyze();
    expect(heroResults.violations).toEqual([]);

    await page.getByTestId('xray-mobile-why-button').click();
    await expect(page.getByRole('dialog', { name: 'Why this is risky' })).toBeVisible();
    const sheetResults = await new AxeBuilder({ page })
      .include('[data-testid="xray-mobile-sheet"]')
      .analyze();
    expect(sheetResults.violations).toEqual([]);
  });
});
