import { expect, test } from '@playwright/test';

const MOBILE_VIEWPORTS = [
  { width: 320, height: 800 },
  { width: 375, height: 812 },
  { width: 390, height: 844 },
  { width: 430, height: 932 },
  { width: 768, height: 1024 },
] as const;

async function expectNoClosedNestedScroll(page: import('@playwright/test').Page) {
  const scrollRegions = await page.getByTestId('hero-xray').locator('*').evaluateAll((elements) =>
    elements.flatMap((element) => {
      const node = element as HTMLElement;
      const style = getComputedStyle(node);
      const rect = node.getBoundingClientRect();
      const visible = style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
      const overflows = node.scrollWidth > node.clientWidth + 1 || node.scrollHeight > node.clientHeight + 1;
      const scrollable = /(auto|scroll)/.test(`${style.overflowX} ${style.overflowY}`);
      return visible && overflows && scrollable
        ? [{ testid: node.dataset.testid ?? null, tag: node.tagName.toLowerCase() }]
        : [];
    }),
  );
  expect(scrollRegions).toEqual([]);
}

async function expectMinimumTarget(locator: import('@playwright/test').Locator) {
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.height).toBeGreaterThanOrEqual(44);
  expect(box!.width).toBeGreaterThanOrEqual(44);
}

async function expectDesktopPythonHighlight(page: import('@playwright/test').Page) {
  const codeScroller = page.getByTestId('xray-code');
  await codeScroller.evaluate((node) => {
    node.scrollLeft = node.scrollWidth;
  });
  await expect.poll(() => codeScroller.evaluate((node) => node.scrollLeft)).toBeGreaterThan(0);
  await page.getByRole('tab', { name: 'Python', exact: true }).click();
  await expect.poll(() => codeScroller.evaluate((node) => node.scrollLeft)).toBe(0);

  const highlightedRow = page.getByTestId('xray-highlight-line');
  await expect(highlightedRow.locator('code')).toHaveText(
    'client.track_metric("checkout.probe", 1, properties=props)',
  );
  const highlightGeometry = await highlightedRow.evaluate((row) => {
    const scroller = row.closest('pre')!;
    scroller.scrollLeft = scroller.scrollWidth;
    const code = row.querySelector('code')!;
    const text = code.textContent!;
    const tail = 'properties=props)';
    const textNode = code.firstChild!;
    const range = document.createRange();
    range.setStart(textNode, text.indexOf(tail));
    range.setEnd(textNode, text.length);
    const rowRect = row.getBoundingClientRect();
    const scrollerRect = scroller.getBoundingClientRect();
    const tailRect = range.getBoundingClientRect();
    return {
      rowWidth: rowRect.width,
      rowScrollWidth: row.scrollWidth,
      scrollerClientWidth: scroller.clientWidth,
      tailInsideRow: tailRect.left >= rowRect.left - 1 && tailRect.right <= rowRect.right + 1,
      tailVisibleAtMaxScroll:
        tailRect.left >= scrollerRect.left - 1 && tailRect.right <= scrollerRect.right + 1,
      backgroundColor: getComputedStyle(row).backgroundColor,
    };
  });
  expect(highlightGeometry.rowWidth).toBeGreaterThan(highlightGeometry.scrollerClientWidth);
  expect(highlightGeometry.rowWidth).toBeGreaterThanOrEqual(highlightGeometry.rowScrollWidth - 1);
  expect(highlightGeometry.tailInsideRow).toBe(true);
  expect(highlightGeometry.tailVisibleAtMaxScroll).toBe(true);
  expect(highlightGeometry.backgroundColor).not.toBe('rgba(0, 0, 0, 0)');
}

async function swipeUpInsideCode(
  page: import('@playwright/test').Page,
  context: import('@playwright/test').BrowserContext,
) {
  const code = page.getByTestId('xray-code');
  await code.scrollIntoViewIfNeeded();
  const box = await code.boundingBox();
  expect(box).not.toBeNull();
  const viewport = page.viewportSize()!;
  const x = Math.max(20, Math.min(viewport.width - 20, box!.x + box!.width / 2));
  const startY = Math.max(120, Math.min(viewport.height - 80, box!.y + box!.height * 0.75));
  const endY = Math.max(40, startY - 240);
  const before = await page.evaluate(() => window.scrollY);
  const cdp = await context.newCDPSession(page);

  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x, y: startY, radiusX: 2, radiusY: 2, force: 1 }],
  });
  for (let step = 1; step <= 6; step += 1) {
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [
        {
          x,
          y: startY + ((endY - startY) * step) / 6,
          radiusX: 2,
          radiusY: 2,
          force: 1,
        },
      ],
    });
    await page.waitForTimeout(32);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(before + 20);
}

for (const viewport of MOBILE_VIEWPORTS) {
  test.describe(`Hero X-Ray mobile ${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport, hasTouch: true, isMobile: true });

    test('has a non-trapping, reload-stable mobile interaction surface', async ({ page, context }) => {
      await page.goto('/?lang=go&snapshot=true&ambient=off&campaign=phase13');

      const hero = page.getByTestId('hero-xray');
      const select = page.getByRole('combobox', { name: 'Language' });
      await expect(select).toBeVisible();
      await expect(page.getByRole('tablist', { name: 'Primary languages' })).toBeHidden();
      await expect(page.getByTestId('xray-mobile-summary')).toBeVisible();
      await expect(page.getByLabel('Finding annotation')).toBeHidden();
      await expect(page.getByTestId('xray-mobile-outcome')).toHaveText('CRITICAL · UNBOUNDED');
      await expect(page.getByTestId('xray-desktop-outcome')).toBeHidden();
      await expect(page.getByLabel('Severity distribution')).toHaveCount(0);
      await expect(page.locator('[data-severity]')).toHaveCount(0);

      const documentOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(documentOverflow).toBeLessThanOrEqual(1);
      await expectNoClosedNestedScroll(page);

      await expectMinimumTarget(select);
      await expectMinimumTarget(page.getByTestId('xray-mobile-why-button'));
      await expectMinimumTarget(page.getByTestId('xray-mobile-fix-button'));
      await expectMinimumTarget(page.getByRole('link', { name: /Try with your code/i }));

      const duplicateIds = await hero.locator('[id]').evaluateAll((elements) => {
        const counts = new Map<string, number>();
        for (const element of elements) {
          counts.set(element.id, (counts.get(element.id) ?? 0) + 1);
        }
        return [...counts.entries()].filter(([, count]) => count > 1);
      });
      expect(duplicateIds).toEqual([]);

      await select.selectOption('lua');
      await expect(page).toHaveURL(/(?:\?|&)lang=lua(?:&|$)/);
      await expect(page).toHaveURL(/(?:\?|&)campaign=phase13(?:&|$)/);
      await page.reload();
      await expect(select).toHaveValue('lua');
      await expect(page.locator('[data-line-number="8"]')).toBeVisible();
      await expect(page.getByTestId('xray-context-leading-ellipsis')).toBeVisible();
      await expect(page.getByTestId('xray-context-trailing-ellipsis')).toHaveCount(0);

      const whyButton = page.getByTestId('xray-mobile-why-button');
      await whyButton.click();
      await expect(page.getByRole('dialog', { name: 'Why this is risky' })).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(whyButton).toBeFocused();

      const fixButton = page.getByTestId('xray-mobile-fix-button');
      await fixButton.click();
      await expect(page.getByRole('dialog', { name: 'How to fix' })).toBeVisible();
      const backdrop = page.locator('body > div.fixed.inset-0[data-state="open"]');
      await expect(backdrop).toBeVisible();
      await backdrop.click({ position: { x: 8, y: 8 } });
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(fixButton).toBeFocused();

      await swipeUpInsideCode(page, context);
    });
  });
}

test('Hero X-Ray desktop 1440 preserves tabs, fixed IDE, annotation, code scrolling, and overlay', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/?lang=go&snapshot=true&ambient=off');

  await expect(page.getByRole('combobox', { name: 'Language', exact: true })).toBeHidden();
  await expect(page.getByRole('tablist', { name: 'Primary languages' })).toBeVisible();
  await expect(page.getByRole('tab')).toHaveCount(6);
  const moreLanguages = page.getByRole('combobox', { name: 'More languages' });
  await moreLanguages.click();
  await expect(page.getByRole('option')).toHaveCount(16);
  await page.keyboard.press('Escape');
  await expect(moreLanguages).toBeFocused();
  await expect(page.getByLabel('Finding annotation')).toBeVisible();
  await expect(page.getByTestId('xray-mobile-summary')).toBeHidden();
  await expect(page.getByLabel('Severity distribution')).toHaveCount(0);
  const desktopOutcome = page.getByTestId('xray-desktop-outcome');
  await expect(desktopOutcome).toBeVisible();
  await expect(desktopOutcome).toHaveText('CRITICAL · UNBOUNDED');
  await expect(desktopOutcome).toHaveCSS('visibility', 'visible');
  await expect(desktopOutcome).toHaveCSS('opacity', '1');
  await expect(page.getByTestId('xray-mobile-outcome')).toBeHidden();
  await expect(page.getByTestId('xray-ide')).toHaveCSS('height', '360px');
  await expect(page.getByTestId('xray-code')).toHaveCSS('overflow-x', 'auto');
  await expect(page.getByTestId('xray-code')).toHaveCSS('overflow-y', 'auto');
  await expect(page.getByTestId('xray-annotation-outcome')).toBeVisible();
  await expect(page.getByTestId('xray-proof-engine')).toBeVisible();
  await expect(page.getByTestId('xray-annotation-impact')).toBeVisible();
  await expect(page.getByTestId('xray-ssa-pill')).toHaveCount(0);
  await expect(page.locator('[data-severity]')).toHaveCount(0);
  await expect(page.getByTestId('hero-xray').locator('video')).toHaveCount(0);

  const ideBox = await page.getByTestId('xray-ide').boundingBox();
  const codePaneBox = await page.getByTestId('xray-code-pane').boundingBox();
  const annotationPaneBox = await page.getByTestId('xray-annotation-pane').boundingBox();
  expect(ideBox).not.toBeNull();
  expect(codePaneBox).not.toBeNull();
  expect(annotationPaneBox).not.toBeNull();
  expect(codePaneBox!.height).toBeLessThanOrEqual(ideBox!.height + 1);
  expect(annotationPaneBox!.height).toBeLessThanOrEqual(ideBox!.height + 1);
  expect(codePaneBox!.y + codePaneBox!.height).toBeLessThanOrEqual(ideBox!.y + ideBox!.height + 1);
  expect(annotationPaneBox!.y + annotationPaneBox!.height).toBeLessThanOrEqual(
    ideBox!.y + ideBox!.height + 1,
  );

  await page.getByTestId('xray-why-risky-toggle').click();
  await expect(page.getByTestId('xray-overlay-why')).toBeVisible();
  await expect(page.getByTestId('xray-why-risky-body')).toContainText('Datadog resource name');
  await page.getByRole('button', { name: /^Close$/ }).click();

  await expectDesktopPythonHighlight(page);
});

for (const viewport of [
  { width: 1024, height: 768 },
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
]) {
  test(`Hero X-Ray desktop ${viewport.width} keeps navigation and fixed proof header in bounds`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto('/?lang=go&snapshot=true&ambient=off&campaign=phase13');

    const hero = page.getByTestId('hero-xray');
    const more = page.getByRole('combobox', { name: 'More languages' });
    await expect(page.getByRole('tab')).toHaveCount(6);
    await expect(more).toHaveText('More languages');
    const moreGeometry = await more.evaluate((node) => ({
      clientHeight: node.clientHeight,
      scrollHeight: node.scrollHeight,
      whiteSpace: getComputedStyle(node).whiteSpace,
    }));
    expect(moreGeometry.whiteSpace).toBe('nowrap');
    expect(moreGeometry.scrollHeight).toBeLessThanOrEqual(moreGeometry.clientHeight + 1);
    const [navBox, tablistBox, wrapperBox, firstTabBox, lastTabBox, moreBox] = await Promise.all([
      page.getByTestId('xray-desktop-language-nav').boundingBox(),
      page.getByRole('tablist', { name: 'Primary languages' }).boundingBox(),
      page.getByTestId('xray-more-languages-wrapper').boundingBox(),
      page.getByRole('tab', { name: 'Go', exact: true }).boundingBox(),
      page.getByRole('tab', { name: 'Rust', exact: true }).boundingBox(),
      more.boundingBox(),
    ]);
    expect(navBox).not.toBeNull();
    expect(tablistBox).not.toBeNull();
    expect(wrapperBox).not.toBeNull();
    expect(firstTabBox).not.toBeNull();
    expect(lastTabBox).not.toBeNull();
    expect(moreBox).not.toBeNull();
    expect(tablistBox!.x).toBeGreaterThanOrEqual(navBox!.x - 1);
    expect(firstTabBox!.x).toBeGreaterThanOrEqual(navBox!.x - 1);
    expect(lastTabBox!.x + lastTabBox!.width).toBeLessThanOrEqual(wrapperBox!.x + 1);
    expect(moreBox!.x).toBeGreaterThanOrEqual(lastTabBox!.x + lastTabBox!.width - 1);
    expect(moreBox!.x + moreBox!.width).toBeLessThanOrEqual(
      wrapperBox!.x + wrapperBox!.width + 1,
    );
    expect(wrapperBox!.x + wrapperBox!.width).toBeLessThanOrEqual(
      navBox!.x + navBox!.width + 1,
    );
    await expect(page.getByTestId('xray-ide')).toHaveCSS('height', '360px');
    await expect(hero.locator('video')).toHaveCount(0);

    const documentOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(documentOverflow).toBeLessThanOrEqual(1);

    const annotation = page.getByLabel('Finding annotation');
    const header = page.getByTestId('xray-annotation-header');
    const detailScroll = page.getByTestId('xray-annotation-scroll');
    const headerBefore = await header.boundingBox();
    expect(headerBefore).not.toBeNull();
    await detailScroll.evaluate((node) => {
      node.scrollTop = node.scrollHeight;
    });
    const headerAfter = await header.boundingBox();
    expect(headerAfter).not.toBeNull();
    expect(Math.abs(headerAfter!.y - headerBefore!.y)).toBeLessThanOrEqual(1);
    await expect(page.getByTestId('xray-annotation-outcome')).toBeVisible();
    await expect(page.getByTestId('xray-proof-engine')).toBeVisible();
    await expect(page.getByTestId('xray-annotation-impact')).toBeVisible();

    const annotationOverflow = await annotation.evaluate((node) => ({
      outerX: node.scrollWidth - node.clientWidth,
      detailX:
        node.querySelector<HTMLElement>('[data-testid="xray-annotation-scroll"]')!.scrollWidth -
        node.querySelector<HTMLElement>('[data-testid="xray-annotation-scroll"]')!.clientWidth,
    }));
    expect(annotationOverflow.outerX).toBeLessThanOrEqual(1);
    expect(annotationOverflow.detailX).toBeLessThanOrEqual(1);

    const visibleScrollableRegions = await hero.locator('*').evaluateAll((elements) =>
      elements.flatMap((element) => {
        const node = element as HTMLElement;
        const style = getComputedStyle(node);
        const rect = node.getBoundingClientRect();
        const overflows =
          node.scrollWidth > node.clientWidth + 1 || node.scrollHeight > node.clientHeight + 1;
        const scrollable = /(auto|scroll)/.test(`${style.overflowX} ${style.overflowY}`);
        return rect.width > 0 && rect.height > 0 && overflows && scrollable
          ? [node.dataset.testid ?? node.getAttribute('aria-label') ?? node.tagName]
          : [];
      }),
    );
    expect(visibleScrollableRegions.sort()).toEqual([
      'xray-annotation-scroll',
      'xray-code',
    ]);
    const horizontalScrollableRegions = await hero.locator('*').evaluateAll((elements) =>
      elements.flatMap((element) => {
        const node = element as HTMLElement;
        const style = getComputedStyle(node);
        const rect = node.getBoundingClientRect();
        const horizontallyScrollable =
          node.scrollWidth > node.clientWidth + 1 && /(auto|scroll)/.test(style.overflowX);
        return rect.width > 0 && rect.height > 0 && horizontallyScrollable
          ? [node.dataset.testid ?? node.getAttribute('aria-label') ?? node.tagName]
          : [];
      }),
    );
    expect(horizontalScrollableRegions).toEqual(['xray-code']);

    const idleMoreStyle = await more.evaluate((node) => {
      const style = getComputedStyle(node);
      return {
        backgroundColor: style.backgroundColor,
        borderColor: style.borderColor,
        boxShadow: style.boxShadow,
      };
    });
    await expect(more).toHaveAttribute('data-secondary-active', 'false');
    expect(idleMoreStyle.backgroundColor).not.toBe('rgba(0, 0, 0, 0)');
    expect(idleMoreStyle.boxShadow).toBe('none');
    await more.focus();
    await expect(more).toBeFocused();
    await expect
      .poll(() => more.evaluate((node) => getComputedStyle(node).boxShadow))
      .not.toBe(idleMoreStyle.boxShadow);

    await more.click();
    const menu = page.getByTestId('xray-more-languages-content');
    await expect(menu).toBeVisible();
    await expect(page.getByRole('option')).toHaveCount(16);
    const menuPresentation = await menu.evaluate((node) => {
      const style = getComputedStyle(node);
      const rect = node.getBoundingClientRect();
      return {
        backgroundColor: style.backgroundColor,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        left: rect.left,
      };
    });
    expect(menuPresentation.backgroundColor).toBe('rgb(11, 17, 26)');
    expect(menuPresentation.top).toBeGreaterThanOrEqual(0);
    expect(menuPresentation.left).toBeGreaterThanOrEqual(0);
    expect(menuPresentation.right).toBeLessThanOrEqual(viewport.width);
    expect(menuPresentation.bottom).toBeLessThanOrEqual(viewport.height);
    await page.getByRole('option', { name: 'Lua', exact: true }).click();
    await expect(more).toHaveAttribute('data-secondary-active', 'true');
    await expect(more).toHaveText('Lua');
    await expect(more).toBeFocused();
    const xrayCode = page.getByTestId('xray-code');
    await xrayCode.focus();
    await expect(xrayCode).toBeFocused();
    const activeMoreStyle = await more.evaluate((node) => {
      const style = getComputedStyle(node);
      return {
        backgroundColor: style.backgroundColor,
        borderColor: style.borderColor,
        boxShadow: style.boxShadow,
      };
    });
    await expect(more).toHaveClass(/border-sky-300\/60/);
    await expect(more).toHaveClass(/bg-sky-400\/\[0\.09\]/);
    expect(activeMoreStyle.boxShadow).toBe('none');

    await more.click();
    await expect(menu).toBeVisible();
    await menu.evaluate((node) =>
      Promise.all(node.getAnimations().map((animation) => animation.finished)),
    );
    await page.mouse.click(8, 8);
    await expect(menu).toHaveCount(0);

    await expectDesktopPythonHighlight(page);
    const overflowAfterPython = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflowAfterPython).toBeLessThanOrEqual(1);
  });
}

for (const viewport of [
  { width: 360, height: 800 },
  { width: 390, height: 844 },
]) {
  test(`Hero X-Ray mobile ${viewport.width} keeps the full Python finding inside its red row`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto('/?lang=py&snapshot=true&ambient=off&campaign=phase13');

    const highlightedRow = page.getByTestId('xray-highlight-line');
    await expect(highlightedRow.locator('code')).toHaveText(
      'client.track_metric("checkout.probe", 1, properties=props)',
    );
    const mobileGeometry = await highlightedRow.evaluate((row) => {
      const scroller = row.closest('pre')!;
      const rowRect = row.getBoundingClientRect();
      const scrollerRect = scroller.getBoundingClientRect();
      return {
        rowScrollWidth: row.scrollWidth,
        rowClientWidth: row.clientWidth,
        insideScroller:
          rowRect.left >= scrollerRect.left - 1 && rowRect.right <= scrollerRect.right + 1,
        whiteSpace: getComputedStyle(scroller).whiteSpace,
      };
    });
    expect(mobileGeometry.rowScrollWidth).toBeLessThanOrEqual(mobileGeometry.rowClientWidth + 1);
    expect(mobileGeometry.insideScroller).toBe(true);
    expect(mobileGeometry.whiteSpace).toBe('pre-wrap');
    const documentOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(documentOverflow).toBeLessThanOrEqual(1);
  });
}

test('desktop secondary language persists with query parameters and primary keyboard focus is roving', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/?campaign=phase13&snapshot=true&ambient=off&lang=lua');

  const more = page.getByRole('combobox', { name: 'More languages' });
  await expect(more).toHaveText('Lua');
  await expect(more).toHaveAttribute('data-secondary-active', 'true');
  for (const tab of await page.getByRole('tab').all()) {
    await expect(tab).toHaveAttribute('aria-selected', 'false');
  }
  const goTab = page.getByRole('tab', { name: 'Go', exact: true });
  await expect(goTab).toHaveAttribute('tabindex', '0');
  await expect(page.getByTestId('xray-code')).toContainText('ngx.var.upstream_addr');
  await expect(page).toHaveURL(/(?:\?|&)campaign=phase13(?:&|$)/);
  await page.reload();
  await expect(more).toHaveText('Lua');
  // SSR now supplies Lua immediately. Wait until React attaches the controlled
  // select handler; the server-rendered value alone is not hydration evidence.
  await expect.poll(() => more.evaluate((node) =>
    Object.keys(node).some((key) => key.startsWith('__reactProps$')),
  )).toBe(true);

  await more.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('xray-more-languages-content')).toBeVisible();
  await expect(page.getByRole('option', { name: 'Lua', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('option', { name: 'Kotlin', exact: true })).toHaveAttribute(
    'data-highlighted',
    '',
  );
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('xray-more-languages-content')).toHaveCount(0);
  await expect(more).toBeFocused();

  await page.keyboard.press(' ');
  await expect(page.getByTestId('xray-more-languages-content')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(more).toBeFocused();

  await more.click();
  await expect(page.getByTestId('xray-more-languages-content')).toBeVisible();
  await page.getByRole('option', { name: 'YAML', exact: true }).click();
  await expect(page).toHaveURL(/(?:\?|&)lang=yaml(?:&|$)/);
  await expect(page).toHaveURL(/(?:\?|&)campaign=phase13(?:&|$)/);
  await expect(more).toHaveText('YAML');

  await goTab.focus();
  await page.keyboard.press('ArrowLeft');
  const rustTab = page.getByRole('tab', { name: 'Rust', exact: true });
  await expect(rustTab).toBeFocused();
  await expect(rustTab).toHaveAttribute('aria-selected', 'true');
  await expect(more).toHaveText('More languages');
  await page.keyboard.press('Home');
  await expect(goTab).toBeFocused();
  await page.keyboard.press('End');
  await expect(rustTab).toBeFocused();
});

test('entering the desktop breakpoint closes the controlled mobile Sheet', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?lang=go&snapshot=true&ambient=off');
  await page.getByTestId('xray-mobile-why-button').click();
  await expect(page.getByRole('dialog', { name: 'Why this is risky' })).toBeVisible();

  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const activeTab = page.getByRole('tab', { name: 'Go', exact: true });
  await expect(activeTab).toBeVisible();
  await expect(activeTab).toHaveAttribute('aria-selected', 'true');
  await expect(activeTab).toBeFocused();
});

test('entering mobile closes the desktop-only expansion overlay', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/?lang=go&snapshot=true&ambient=off');
  await page.getByTestId('xray-why-risky-toggle').click();
  await expect(page.getByTestId('xray-overlay-why')).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByTestId('xray-overlay-why')).toHaveCount(0);
  await expect(page.getByRole('combobox', { name: 'Language' })).toBeVisible();
  await expect(page.getByTestId('xray-mobile-summary')).toBeVisible();
});
