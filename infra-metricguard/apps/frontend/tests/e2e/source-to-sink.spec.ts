// tests/e2e/source-to-sink.spec.ts
import { expect, test } from "@playwright/test";

test.describe("Source → 5-layer → Sink section", () => {
  test("default: backdrop video present, 5 labels in order, verdict resolves", async ({ page }) => {
    await page.goto("/");
    // Scroll the pipeline itself into view so its IntersectionObserver fires
    // promptly and the step animation starts (hardens vs the cold-run flake).
    await page.getByTestId("source-to-sink-pipeline").scrollIntoViewIfNeeded();

    // Backdrop video reuses the relocated warp-burst asset.
    const video = page.getByTestId("source-to-sink-video");
    await expect(video).toBeAttached();
    await expect(video.locator('source[type="video/webm"]')).toHaveAttribute(
      "src",
      "/source-to-sink-ambient/loop.webm",
    );

    // 5 layer labels render in order.
    await expect(page.getByTestId("s2s-label-1")).toHaveText("Semgrep");
    await expect(page.getByTestId("s2s-label-2")).toHaveText("DFA");
    await expect(page.getByTestId("s2s-label-3")).toHaveText("SSA");
    await expect(page.getByTestId("s2s-label-4")).toHaveText("Signal classifier");
    await expect(page.getByTestId("s2s-label-5")).toHaveText("LCFL");

    // The animation resolves to the TRUE_DANGER / modeled $5,000 verdict.
    await expect(page.getByTestId("s2s-verdict-level")).toBeVisible({ timeout: 10000 });
    await expect(page.getByTestId("s2s-verdict-level")).toContainText("TRUE_DANGER");
    await expect(page.getByTestId("s2s-verdict-level")).toContainText("$5,000");
  });

  test("the metric sink is drawn but never explodes", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("source-to-sink-pipeline").scrollIntoViewIfNeeded();
    const sink = page.getByTestId("s2s-sink");
    await expect(sink).toBeAttached();
    await expect(sink).toHaveAttribute("data-exploded", "false");
    await expect(page.getByTestId("s2s-verdict-level")).toBeVisible({ timeout: 10000 });
    await expect(sink).toHaveAttribute("data-exploded", "false");
    await expect(sink).toHaveAttribute("data-quarantined", "true");
  });

  test("?snapshot=true: static final state (verdict already shown), poster backdrop, no layout jump", async ({ page }) => {
    await page.goto("/?snapshot=true");
    await page.getByTestId("source-to-sink-section").scrollIntoViewIfNeeded();
    await expect(page.getByTestId("s2s-verdict-level")).toBeVisible();
    for (let n = 1; n <= 5; n++) {
      await expect(page.getByTestId(`s2s-gate-${n}`)).toHaveAttribute("data-lit", "true");
    }
    await expect(page.getByTestId("source-to-sink-poster")).toBeAttached();
    await expect(page.getByTestId("source-to-sink-video")).toHaveCount(0);
  });

  test("reduced-motion: static final state + poster backdrop", async ({ browser }) => {
    const ctx = await browser.newContext({ reducedMotion: "reduce" });
    const page = await ctx.newPage();
    await page.goto("/");
    await page.getByTestId("source-to-sink-section").scrollIntoViewIfNeeded();
    await expect(page.getByTestId("s2s-verdict-level")).toBeVisible();
    await expect(page.getByTestId("source-to-sink-poster")).toBeAttached();
    await expect(page.getByTestId("source-to-sink-video")).toHaveCount(0);
    await ctx.close();
  });

  test("?ambient=off: backdrop video removed, SVG pipeline still renders", async ({ page }) => {
    await page.goto("/?ambient=off");
    await page.getByTestId("source-to-sink-section").scrollIntoViewIfNeeded();
    await expect(page.getByTestId("source-to-sink-video")).toHaveCount(0);
    await expect(page.getByTestId("source-to-sink-poster")).toHaveCount(0);
    await expect(page.getByTestId("source-to-sink-pipeline")).toBeVisible();
    await expect(page.getByTestId("s2s-label-1")).toHaveText("Semgrep");
  });

  test("LCFL copy is illustrative, not a live-telemetry claim", async ({ page }) => {
    await page.goto("/?snapshot=true");
    await page.getByTestId("source-to-sink-section").scrollIntoViewIfNeeded();
    await expect(page.getByTestId("s2s-annotation-5")).toContainText("projected");
    await expect(page.getByTestId("s2s-illustrative")).toContainText(/illustrative/i);
  });

  test("mobile: all 5 labels + verdict legible at 390x844", async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await ctx.newPage();
    await page.goto("/?snapshot=true");
    await page.getByTestId("source-to-sink-section").scrollIntoViewIfNeeded();
    for (let n = 1; n <= 5; n++) {
      await expect(page.getByTestId(`s2s-label-${n}`)).toBeVisible();
    }
    await expect(page.getByTestId("s2s-verdict-level")).toBeVisible();
    await ctx.close();
  });

  test("removal pin: the old 'One label. A million time series.' section is gone", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByText("One label. A million time series.")).toHaveCount(0);
  });

  test("offscreen-pause: backdrop video plays in view, pauses after scrolling away", async ({ page }) => {
    await page.goto("/");
    const video = page.getByTestId("source-to-sink-video");
    await page.getByTestId("source-to-sink-section").scrollIntoViewIfNeeded();
    await expect
      .poll(async () => video.evaluate((v: HTMLVideoElement) => !v.paused), { timeout: 6000 })
      .toBe(true);
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expect
      .poll(async () => video.evaluate((v: HTMLVideoElement) => v.paused), { timeout: 6000 })
      .toBe(true);
  });
});
