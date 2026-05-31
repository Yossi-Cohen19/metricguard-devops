import { test, expect } from '@playwright/test';
import { renderHeroScreenshot, _disposeBrowser } from '../../src/lib/og/playwright-renderer';

const HERO_PROXY_HTML = `<!doctype html>
<html><head><style>
  body{margin:0;background:#0a0a0a;color:#fafafa;font-family:system-ui;width:1200px;height:630px;display:flex;align-items:center;justify-content:center;}
  .glow{font-size:160px;font-weight:700;color:#ff1a1a;text-shadow:0 0 24px #ff1a1a,0 0 64px rgba(255,26,26,0.45);}
</style></head><body><div class="glow" data-hero-ready="true">$47,283</div></body></html>`;
const URL = 'data:text/html;charset=utf-8,' + encodeURIComponent(HERO_PROXY_HTML);

test.afterAll(async () => { await _disposeBrowser(); });

test('hero render — Playwright PNG matches snapshot at deviceScaleFactor 2', async () => {
  const png = await renderHeroScreenshot({
    url: URL, width: 1200, height: 630,
    readinessSelector: '[data-hero-ready="true"]',
    deviceScaleFactor: 2,
  });
  expect(png).toMatchSnapshot('hero-1200x630-dpr2.png', { maxDiffPixelRatio: 0.02 });
});
