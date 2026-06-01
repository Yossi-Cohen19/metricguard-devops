import { describe, expect, it } from "vitest";
import {
  ROI_SNAPSHOT_DEFAULTS,
  ROI_SNAPSHOT_LIMITS,
  estimateMonthlySavings,
} from "@/lib/marketing/roi";

describe("estimateMonthlySavings (Spec 3 §4.4)", () => {
  it("caps savings at services * 250 when 18% of spend exceeds the per-service ceiling", () => {
    expect(estimateMonthlySavings({ teamSize: 50, currentSpendUSD: 100_000, services: 10 })).toBe(2_500);
  });

  it("returns 18% of spend when below the per-service ceiling", () => {
    expect(estimateMonthlySavings({ teamSize: 50, currentSpendUSD: 10_000, services: 100 })).toBe(1_800);
  });

  it("clamps to non-negative integers on zero/garbage input", () => {
    expect(estimateMonthlySavings({ teamSize: 0, currentSpendUSD: 0, services: 0 })).toBe(0);
    expect(estimateMonthlySavings({ teamSize: -5, currentSpendUSD: -1_000, services: -3 })).toBe(0);
  });

  it("exports defaults inside the documented input limits", () => {
    expect(ROI_SNAPSHOT_DEFAULTS.teamSize).toBeGreaterThanOrEqual(ROI_SNAPSHOT_LIMITS.teamSize.min);
    expect(ROI_SNAPSHOT_DEFAULTS.currentSpendUSD).toBeLessThanOrEqual(ROI_SNAPSHOT_LIMITS.currentSpendUSD.max);
    expect(estimateMonthlySavings(ROI_SNAPSHOT_DEFAULTS)).toBeGreaterThan(0);
  });

  it("is a pure function (same input → same output, no globals)", () => {
    const args = { teamSize: 25, currentSpendUSD: 20_000, services: 40 };
    expect(estimateMonthlySavings(args)).toBe(estimateMonthlySavings(args));
  });
});
