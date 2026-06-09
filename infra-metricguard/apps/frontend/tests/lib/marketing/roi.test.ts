import { describe, expect, it } from "vitest";
import {
  ROI_SNAPSHOT_DEFAULTS,
  ROI_SNAPSHOT_LIMITS,
  estimateMonthlySavings,
} from "@/lib/marketing/roi";

// 2026-06-09 — `teamSize` removed from RoiSnapshotInput. The savings formula
// never consumed it; surfacing a teamSize slider was a UX honesty failure.
describe("estimateMonthlySavings (Spec 3 §4.4)", () => {
  it("caps savings at services * 250 when 18% of spend exceeds the per-service ceiling", () => {
    expect(estimateMonthlySavings({ currentSpendUSD: 100_000, services: 10 })).toBe(2_500);
  });

  it("returns 18% of spend when below the per-service ceiling", () => {
    expect(estimateMonthlySavings({ currentSpendUSD: 10_000, services: 100 })).toBe(1_800);
  });

  it("clamps to non-negative integers on zero/garbage input", () => {
    expect(estimateMonthlySavings({ currentSpendUSD: 0, services: 0 })).toBe(0);
    expect(estimateMonthlySavings({ currentSpendUSD: -1_000, services: -3 })).toBe(0);
  });

  it("exports defaults inside the documented input limits", () => {
    expect(ROI_SNAPSHOT_DEFAULTS.currentSpendUSD).toBeGreaterThanOrEqual(ROI_SNAPSHOT_LIMITS.currentSpendUSD.min);
    expect(ROI_SNAPSHOT_DEFAULTS.currentSpendUSD).toBeLessThanOrEqual(ROI_SNAPSHOT_LIMITS.currentSpendUSD.max);
    expect(ROI_SNAPSHOT_DEFAULTS.services).toBeGreaterThanOrEqual(ROI_SNAPSHOT_LIMITS.services.min);
    expect(ROI_SNAPSHOT_DEFAULTS.services).toBeLessThanOrEqual(ROI_SNAPSHOT_LIMITS.services.max);
    expect(estimateMonthlySavings(ROI_SNAPSHOT_DEFAULTS)).toBeGreaterThan(0);
  });

  it("is a pure function (same input → same output, no globals)", () => {
    const args = { currentSpendUSD: 20_000, services: 40 };
    expect(estimateMonthlySavings(args)).toBe(estimateMonthlySavings(args));
  });

  it("does NOT expose a teamSize field on the input type or limits (2026-06-09)", () => {
    // Compile-time guarantee via the type system + runtime guarantee via the
    // limits object: a Team size slider would have no way to plug into the
    // formula without re-introducing the dead input the rewrite removed.
    expect(Object.keys(ROI_SNAPSHOT_LIMITS).sort()).toEqual(['currentSpendUSD', 'services']);
    expect(Object.keys(ROI_SNAPSHOT_DEFAULTS).sort()).toEqual(['currentSpendUSD', 'services']);
  });
});
