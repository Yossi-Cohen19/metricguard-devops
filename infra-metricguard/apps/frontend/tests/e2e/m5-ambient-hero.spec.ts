import { test, expect } from '@playwright/test';

// M5 — hero ambient loop. The ambient is decorative atmosphere behind the
// hero: it must be present by default, fully removable (?ambient=off), degrade
// to a static poster (snapshot / reduced-motion), and never intercept pointer
// events or sit in front of the interactive HeroXray. Structural assertions +
// artifact screenshots (the see-it-run.spec.ts precedent) — no pixel-diff
// baselines, which would flake against a playing video.

test.describe('M5 hero ambient', () => {
  test('default view renders the deferred ambient video over its low-byte poster', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/');

    const video = page.getByTestId('hero-ambient-video');
    await expect(video).toBeAttached();
    await expect(video).toHaveAttribute('poster', '/hero-ambient/poster-lcp.webp');
    await expect(page.getByTestId('hero-ambient-poster')).toHaveCount(0);

    // Both encoded sources are wired so the UA can pick webm or mp4.
    await expect(video.locator('source[type="video/webm"]')).toHaveAttribute('src', '/hero-ambient/loop.webm');
    await expect(video.locator('source[type="video/mp4"]')).toHaveAttribute('src', '/hero-ambient/loop.mp4');

    // IntersectionObserver should have started playback (hero is above the fold).
    await expect
      .poll(async () => video.evaluate((el: HTMLVideoElement) => el.paused), { timeout: 6000 })
      .toBe(false);

    await page.screenshot({ path: 'test-results/m5-ambient-default-desktop.png', fullPage: true });
  });

  test('?ambient=off removes the ambient entirely (no video, no poster) and the hero still works', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/?ambient=off');

    await expect(page.getByTestId('hero-ambient')).toHaveCount(0);
    await expect(page.getByTestId('hero-ambient-video')).toHaveCount(0);
    await expect(page.getByTestId('hero-ambient-poster')).toHaveCount(0);

    // Hero is fully functional with the ambient absent.
    await expect(page.getByTestId('hero-xray-cost')).toBeVisible();
    await page.screenshot({ path: 'test-results/m5-ambient-off-desktop.png', fullPage: true });
  });

  test('?snapshot=true renders the POSTER only (no <video>)', async ({ page }) => {
    await page.goto('/?snapshot=true');
    await expect(page.getByTestId('hero-ambient-poster')).toBeVisible();
    await expect(page.getByTestId('hero-ambient-video')).toHaveCount(0);
  });

  test('prefers-reduced-motion renders the POSTER only (no <video>)', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await expect(page.getByTestId('hero-ambient-poster')).toBeVisible();
    await expect(page.getByTestId('hero-ambient-video')).toHaveCount(0);
  });

  test('ambient sits BEHIND the hero — pointer-events:none, z-0, HeroXray interactive on top', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/');

    const ambient = page.getByTestId('hero-ambient');
    await expect(ambient).toBeAttached();
    // Decorative layer must not capture clicks and must render behind content.
    await expect(ambient).toHaveCSS('pointer-events', 'none');
    await expect(ambient).toHaveCSS('z-index', '0');

    // HeroXray (above the ambient via the relative z-10 wrapper) is interactive:
    // clicking a language tab replays the trace to the Python finding. If the
    // ambient were on top / capturing events, this click would not land.
    await expect(page.getByTestId('hero-xray-cost')).toBeVisible();
    await page.getByRole('tab', { name: /python|py/i }).click();
    await expect(page.getByTestId('hero-xray-cost')).toHaveText(
      'Azure Monitor / Application Insights',
      { timeout: 3000 },
    );
  });

  test('mobile parity — default + ambient-off screenshots at 390x844', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await expect(page.getByTestId('hero-ambient-video')).toBeAttached();
    await page.screenshot({ path: 'test-results/m5-ambient-default-mobile.png', fullPage: true });

    await page.goto('/?ambient=off');
    await expect(page.getByTestId('hero-ambient')).toHaveCount(0);
    await page.screenshot({ path: 'test-results/m5-ambient-off-mobile.png', fullPage: true });
  });
});
