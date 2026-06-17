// tests/e2e/cardinality-explosion.spec.ts
import { expect, test } from "@playwright/test";

test.describe("Cardinality Explosion centerpiece", () => {
  test("default: video present with both sources, scrolls into view and plays", async ({ page }) => {
    await page.goto("/");
    const section = page.getByTestId("cardinality-explosion");
    await section.scrollIntoViewIfNeeded();
    const video = page.getByTestId("cardinality-explosion-video");
    await expect(video).toBeAttached();
    await expect(video.locator('source[type="video/webm"]')).toHaveAttribute("src", "/cardinality-explosion/loop.webm");
    await expect(video.locator('source[type="video/mp4"]')).toHaveAttribute("src", "/cardinality-explosion/loop.mp4");
    await expect
      .poll(async () => video.evaluate((v: HTMLVideoElement) => !v.paused), { timeout: 6000 })
      .toBe(true);
  });

  test("?ambient=off: no video and no poster, caption still renders", async ({ page }) => {
    await page.goto("/?ambient=off");
    await expect(page.getByTestId("cardinality-explosion-video")).toHaveCount(0);
    await expect(page.getByTestId("cardinality-explosion-poster")).toHaveCount(0);
    await expect(page.getByText("One label. A million time series.")).toBeVisible();
  });

  test("?snapshot=true: poster only", async ({ page }) => {
    await page.goto("/?snapshot=true");
    await page.getByText("One label. A million time series.").scrollIntoViewIfNeeded();
    await expect(page.getByTestId("cardinality-explosion-poster")).toBeAttached();
    await expect(page.getByTestId("cardinality-explosion-video")).toHaveCount(0);
  });

  test("reduced-motion: poster only", async ({ browser }) => {
    const ctx = await browser.newContext({ reducedMotion: "reduce" });
    const page = await ctx.newPage();
    await page.goto("/");
    await page.getByText("One label. A million time series.").scrollIntoViewIfNeeded();
    await expect(page.getByTestId("cardinality-explosion-poster")).toBeAttached();
    await expect(page.getByTestId("cardinality-explosion-video")).toHaveCount(0);
    await ctx.close();
  });

  test("offscreen-pause: hero ambient pauses after scrolling to the bottom", async ({ page }) => {
    await page.goto("/");
    const hero = page.getByTestId("hero-ambient-video");
    await expect
      .poll(async () => hero.evaluate((v: HTMLVideoElement) => !v.paused), { timeout: 6000 })
      .toBe(true);
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expect
      .poll(async () => hero.evaluate((v: HTMLVideoElement) => v.paused), { timeout: 6000 })
      .toBe(true);
  });
});
