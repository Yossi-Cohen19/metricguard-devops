import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

test("/overview page passes WCAG 2.1 AA across hero + strips + charts", async ({ page }) => {
  await page.goto("/devtest/overview");
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .disableRules(["region"])
    .analyze();
  expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([]);
});
