// tests/e2e/cost-hotspot-preview.spec.ts
// D2 — count-up headline stats + rank-ordered treemap cell reveal, exercised
// against the no-auth /preview/cost-hotspot fixture.
// Fixture totals: sum(total_cost)=$19,890 · 7 repos · sum(finding_count)=108.
import { expect, test } from "@playwright/test";

const PREVIEW = "/preview/cost-hotspot";

test.describe("Cost hotspot preview (D2)", () => {
  test("headline stats count up to the fixture totals + treemap renders", async ({ page }) => {
    await page.goto(PREVIEW);
    // Count-up settles within ~320ms; auto-retry covers the ramp.
    await expect(page.getByText("$19,890")).toBeVisible({ timeout: 5000 });
    // The treemap (recharts application region) renders.
    await expect(page.getByRole("application", { name: /cost hotspot treemap/i })).toBeVisible();
    await expect(page.getByText("Where the waste lives")).toBeVisible();
  });

  test("reduced-motion: stats snap to targets, treemap cells static + visible", async ({ browser }) => {
    const ctx = await browser.newContext({ reducedMotion: "reduce" });
    const page = await ctx.newPage();
    await page.goto(PREVIEW);
    // Under reduced motion useCountUp snaps to the target on first render.
    await expect(page.getByText("$19,890")).toBeVisible();
    await expect(page.getByRole("application", { name: /cost hotspot treemap/i })).toBeVisible();
    await ctx.close();
  });

  test("mobile: stats legible at 390x844", async ({ browser }) => {
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      reducedMotion: "reduce",
    });
    const page = await ctx.newPage();
    await page.goto(PREVIEW);
    await expect(page.getByText("$19,890")).toBeVisible();
    await ctx.close();
  });
});
