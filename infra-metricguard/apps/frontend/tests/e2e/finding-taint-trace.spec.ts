// tests/e2e/finding-taint-trace.spec.ts
// D4 — the real source→sink taint trace on /findings/[id], exercised
// against the no-auth /preview/findings/[id] fixture (TRUE_DANGER, $8,400/mo).
import { expect, test } from "@playwright/test";

const PREVIEW = "/preview/findings/demo";

test.describe("Finding taint trace (D4)", () => {
  test("animates 5 gates and resolves to the finding's real verdict", async ({ page }) => {
    await page.goto(PREVIEW);
    // Scroll the trace into view so its IntersectionObserver fires promptly
    // (hardens vs the cold-run flake from #2).
    await page.getByTestId("finding-taint-trace").scrollIntoViewIfNeeded();

    // Real finding stages render in order; the preview fixture has no LCFL
    // observation, so the fifth stage is the metric sink rather than a fake
    // live-cardinality stage.
    await expect(page.getByTestId("ftt-label-1")).toHaveText("Semgrep");
    await expect(page.getByTestId("ftt-label-2")).toHaveText("DFA");
    await expect(page.getByTestId("ftt-label-3")).toHaveText("SSA");
    await expect(page.getByTestId("ftt-label-4")).toHaveText("Signal classifier");
    await expect(page.getByTestId("ftt-label-5")).toHaveText("Metric sink");

    // Resolves to the REAL finding verdict (classification + real cost) — not
    // an illustrative figure. Generous timeout for the stepped sequence.
    await expect(page.getByTestId("ftt-verdict-level")).toBeVisible({ timeout: 10000 });
    await expect(page.getByTestId("ftt-verdict-level")).toContainText("TRUE_DANGER");
    await expect(page.getByTestId("ftt-verdict-level")).toContainText("$8,400");
    await expect(page.getByTestId("ftt-verdict")).toContainText("reaches the metric sink");
    await expect(page.getByText(/never reaches the metric sink/i)).toHaveCount(0);
  });

  test("the metric sink is drawn but never explodes", async ({ page }) => {
    await page.goto(PREVIEW);
    await page.getByTestId("finding-taint-trace").scrollIntoViewIfNeeded();
    const sink = page.getByTestId("ftt-sink");
    await expect(sink).toBeAttached();
    await expect(sink).toHaveAttribute("data-exploded", "false");
    await expect(page.getByTestId("ftt-verdict-level")).toBeVisible({ timeout: 10000 });
    await expect(sink).toHaveAttribute("data-exploded", "false");
  });

  test("reduced-motion: static final state (all gates lit + verdict shown)", async ({ browser }) => {
    const ctx = await browser.newContext({ reducedMotion: "reduce" });
    const page = await ctx.newPage();
    await page.goto(PREVIEW);
    await page.getByTestId("finding-taint-trace").scrollIntoViewIfNeeded();
    await expect(page.getByTestId("ftt-verdict-level")).toBeVisible();
    for (let n = 1; n <= 5; n++) {
      await expect(page.getByTestId(`ftt-gate-${n}`)).toHaveAttribute("data-lit", "true");
    }
    // Replay control is hidden under reduced motion.
    await expect(page.getByTestId("ftt-replay")).toHaveCount(0);
    await ctx.close();
  });

  test("mobile: trace + verdict legible at 390x844", async ({ browser }) => {
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      reducedMotion: "reduce",
    });
    const page = await ctx.newPage();
    await page.goto(PREVIEW);
    await page.getByTestId("finding-taint-trace").scrollIntoViewIfNeeded();
    for (let n = 1; n <= 5; n++) {
      await expect(page.getByTestId(`ftt-label-${n}`)).toBeVisible();
    }
    await expect(page.getByTestId("ftt-verdict-level")).toBeVisible();
    await ctx.close();
  });
});
