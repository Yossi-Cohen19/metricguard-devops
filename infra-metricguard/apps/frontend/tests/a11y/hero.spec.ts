import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const variants = [
  { name: "happy", path: "/devtest/hero?variant=happy" },
  { name: "no-scans", path: "/devtest/hero?variant=no-scans" },
  { name: "all-clean", path: "/devtest/hero?variant=all-clean" },
  { name: "loading", path: "/devtest/hero?variant=loading" },
  {
    name: "mobile-happy",
    path: "/devtest/hero?variant=happy",
    viewport: { width: 375, height: 812 },
  },
] as const;

for (const v of variants) {
  test(`Hero ${v.name} passes WCAG 2.1 AA contrast (Spec §9.5 Inc 4 gate)`, async ({ page }) => {
    if ("viewport" in v && v.viewport) await page.setViewportSize(v.viewport);
    await page.goto(v.path);
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .include('[data-hero-variant], [role="status"]')
      .analyze();
    expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([]);
  });
}
