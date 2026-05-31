import { chromium, type Browser } from 'playwright';

export interface RenderHeroOpts {
  url: string;
  width: number;
  height: number;
  readinessSelector?: string;
  readinessTimeoutMs?: number;
  deviceScaleFactor?: number;
  operationTimeoutMs?: number;
}

let browserPromise: Promise<Browser> | null = null;

async function getBrowser(): Promise<Browser> {
  if (!browserPromise) {
    browserPromise = chromium.launch({
      headless: true,
      args: ['--font-render-hinting=none', '--disable-dev-shm-usage'],
    });
  }
  return browserPromise;
}

export async function _disposeBrowser(): Promise<void> {
  const p = browserPromise;
  browserPromise = null;
  if (p) {
    const b = await p;
    await b.close();
  }
}

export async function renderHeroScreenshot(opts: RenderHeroOpts): Promise<Buffer> {
  const {
    url, width, height,
    readinessSelector,
    readinessTimeoutMs = 10_000,
    deviceScaleFactor = 2,
    operationTimeoutMs = 30_000,
  } = opts;
  const browser = await getBrowser();
  const ctx = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor,
    colorScheme: 'dark',
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(operationTimeoutMs);
  try {
    await page.goto(url, { waitUntil: 'networkidle', timeout: operationTimeoutMs });
    if (readinessSelector) {
      try {
        await page.waitForSelector(readinessSelector, { state: 'visible', timeout: readinessTimeoutMs });
      } catch {
        throw new Error(
          `playwright-renderer: readiness selector "${readinessSelector}" not found within ${readinessTimeoutMs}ms`,
        );
      }
    }
    await page.waitForFunction(
      () => document.fonts.ready.then(() => true),
      undefined,
      { timeout: 5_000 },
    ).catch(() => undefined);
    const png = await page.screenshot({ type: 'png', fullPage: false });
    return png;
  } finally {
    await page.close();
    await ctx.close();
  }
}
