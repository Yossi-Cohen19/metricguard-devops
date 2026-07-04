import { describe, expect, it } from "vitest";
import type { FindingSummary } from "@/lib/api";
import { applyFilters, emptyFilters, parseFilters, serializeFilters } from "../filter-axes";
import { classifierSignalSortRank } from "../trace-labels";

function finding(id: string, classification?: string): FindingSummary {
  return {
    id,
    rule_id: `MG-TEST-${id}`,
    severity: "critical",
    message: "test finding",
    repository: "repo",
    file_path: "metrics.go",
    confidence: 0.9,
    estimated_monthly_cost: 100,
    status: "open",
    owner: "@team",
    fingerprint: `fp-${id}`,
    category: "DYNAMIC_LABEL_VALUE",
    created_at: "2026-07-04T00:00:00Z",
    classification,
  };
}

describe("classification filters", () => {
  it("serializes and parses the classification axis", () => {
    const filters = emptyFilters();
    filters.classification = ["TRUE_DANGER", "NEEDS_REVIEW"];

    const serialized = serializeFilters(filters);
    const parsed = parseFilters(new URLSearchParams(serialized));

    expect(parsed.classification).toEqual(["TRUE_DANGER", "NEEDS_REVIEW"]);
  });

  it("matches classifier values case-insensitively and treats missing values as unclassified", () => {
    const data = [
      finding("1", "true_danger"),
      finding("2", "NEEDS_REVIEW"),
      finding("3"),
    ];

    expect(applyFilters(data, { ...emptyFilters(), classification: ["TRUE_DANGER"] }))
      .toEqual([data[0]]);
    expect(applyFilters(data, { ...emptyFilters(), classification: ["UNCLASSIFIED"] }))
      .toEqual([data[2]]);
  });

  it("sorts true danger ahead of needs review and muted states", () => {
    expect(classifierSignalSortRank("TRUE_DANGER")).toBeLessThan(
      classifierSignalSortRank("NEEDS_REVIEW"),
    );
    expect(classifierSignalSortRank("NEEDS_REVIEW")).toBeLessThan(
      classifierSignalSortRank(undefined),
    );
    expect(classifierSignalSortRank(undefined)).toBeLessThan(classifierSignalSortRank("NOISE"));
  });
});
