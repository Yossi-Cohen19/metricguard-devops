import { test, expect } from '@playwright/test';

// M6 — see-it-run ambient loop. Decorative atmosphere BEHIND the SeeItRun
// terminal: present by default, removable (?ambient=off), poster fallback
// (snapshot / reduced-motion), never capturing pointer events, never replacing
// the real-DOM terminal foreground (M1 invariants must survive).

async function scrollToSeeItRun(page) {
  await page.waitForLoadState('load');
  await page.waitForTimeout(400);
  await page.evaluate(() => {
    const heading = Array.from(document.querySelectorAll('h2')).find(
      (node) => node.textContent?.trim() === 'See it run',
    );
    heading?.scrollIntoView({ block: 'center', behavior: 'instant' });
  });
  await page.waitForTimeout(600);
}

test.describe('M6 see-it-run ambient', () => {
  test('default view renders the autoplaying <video> behind the terminal', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');
    await scrollToSeeItRun(page);

    const video = page.getByTestId('see-it-run-ambient-video');
    await expect(video).toBeAttached();
    await expect(page.getByTestId('see-it-run-ambient-poster')).toHaveCount(0);
    await expect(video.locator('source[type="video/webm"]')).toHaveAttribute('src', '/see-it-run-ambient/loop.webm');
    await expect(video.locator('source[type="video/mp4"]')).toHaveAttribute('src', '/see-it-run-ambient/loop.mp4');

    await expect
      .poll(async () => video.evaluate((el: HTMLVideoElement) => el.paused), { timeout: 6000 })
      .toBe(false);
  });

  test('?ambient=off removes the see-it-run ambient entirely; terminal still works', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/?ambient=off');
    await scrollToSeeItRun(page);

    await expect(page.getByTestId('see-it-run-ambient')).toHaveCount(0);
    await expect(page.getByTestId('see-it-run-ambient-video')).toHaveCount(0);
    // Terminal foreground (M1) intact.
    await page.getByRole('button', { name: 'Click here to see the scanner in action' }).click();
    await expect(page.getByTestId('see-it-run')).toBeVisible();
  });

  test('?snapshot=true renders the POSTER only (no <video>)', async ({ page }) => {
    await page.goto('/?snapshot=true');
    await scrollToSeeItRun(page);
    await expect(page.getByTestId('see-it-run-ambient-poster')).toBeAttached();
    await expect(page.getByTestId('see-it-run-ambient-video')).toHaveCount(0);
  });

  test('prefers-reduced-motion renders the POSTER only (no <video>)', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await scrollToSeeItRun(page);
    await expect(page.getByTestId('see-it-run-ambient-poster')).toBeAttached();
    await expect(page.getByTestId('see-it-run-ambient-video')).toHaveCount(0);
  });

  test('ambient sits BEHIND — pointer-events:none, z-0, and the real terminal foreground survives (M1 invariants)', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    // snapshot mode settles the full scene so the M1 invariant strings render.
    await page.goto('/?snapshot=true');
    await scrollToSeeItRun(page);

    const ambient = page.getByTestId('see-it-run-ambient');
    await expect(ambient).toBeAttached();
    await expect(ambient).toHaveCSS('pointer-events', 'none');
    await expect(ambient).toHaveCSS('z-index', '0');

    // Terminal foreground is real DOM and binds the eye over the ambient:
    // engine list, BLOCKED CI gate, and the at-risk blast-radius figure.
    await page.getByRole('button', { name: 'Click here to see the scanner in action' }).click();
    const scene = page.getByTestId('see-it-run');
    await expect(scene).toContainText('Active Engines');
    await expect(scene).toContainText('BLOCKED');
    await expect(scene).toContainText('$244,660/mo');
  });
});
