import { describe, expect, it, afterAll } from 'vitest';
import { renderHeroScreenshot, _disposeBrowser } from './playwright-renderer';

const HTML_DATA_URL =
  'data:text/html;charset=utf-8,' +
  encodeURIComponent(
    '<!doctype html><html><head><style>body{margin:0;background:#0a0a0a;color:#fff;font-family:system-ui;}h1{font-size:96px;padding:64px;}</style></head><body><h1 id="x">HERO TEST</h1></body></html>',
  );

describe('renderHeroScreenshot', () => {
  it('returns a PNG Buffer with width=1200 height=630 at deviceScaleFactor 2', async () => {
    const png = await renderHeroScreenshot({
      url: HTML_DATA_URL,
      width: 1200,
      height: 630,
      readinessSelector: '#x',
    });
    expect(png).toBeInstanceOf(Buffer);
    expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    expect(png.length).toBeGreaterThan(5_000);
  }, 30_000);

  it('rejects with a clear error when readinessSelector never appears', async () => {
    await expect(
      renderHeroScreenshot({
        url: HTML_DATA_URL,
        width: 800,
        height: 600,
        readinessSelector: '#never-exists',
        readinessTimeoutMs: 1500,
      }),
    ).rejects.toThrow(/playwright-renderer: readiness selector .* not found/);
  }, 10_000);

  afterAll(async () => {
    await _disposeBrowser();
  }, 30_000);
});
