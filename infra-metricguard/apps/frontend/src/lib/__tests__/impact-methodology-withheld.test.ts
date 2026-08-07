import { describe, expect, it } from "vitest";
import {
  buildImpactFormula,
  impactCardinality,
  resolveFindingImpact,
  seriesWithheld,
  withResolvedImpact,
} from "@/lib/impact-methodology";

// The API emits explicit JSON null for series/cardinality fields the scanner
// deliberately WITHHELD (nullable columns since migration 049). The resolver
// must render that state, never rebuild it from archetype defaults — the
// pre-change behaviour fabricated assumedCardinality 5,000 via the
// unknown_dynamic archetype for exactly these rows.

const withheldRow = {
  estimated_monthly_cost: 0,
  metric_cardinality: null,
  assumed_cardinality: null,
  impact_cardinality_archetype: "unknown_dynamic",
  label_name: "tenant",
};

describe("seriesWithheld", () => {
  it("is true when both wire fields are explicit nulls", () => {
    expect(seriesWithheld(withheldRow)).toBe(true);
  });

  it("is false for legacy payloads where the fields are merely absent", () => {
    expect(seriesWithheld({})).toBe(false);
    expect(seriesWithheld({ metric_cardinality: undefined })).toBe(false);
  });

  it("is false when a genuine zero was stated", () => {
    expect(seriesWithheld({ metric_cardinality: 0, assumed_cardinality: 0 })).toBe(false);
  });

  it("is false when live telemetry supplies a real observation", () => {
    expect(
      seriesWithheld({ ...withheldRow, observed_cardinality: 1234 }),
    ).toBe(false);
  });
});

describe("resolveFindingImpact on withheld rows", () => {
  it("does not fabricate the unknown_dynamic 5,000 default", () => {
    const resolved = resolveFindingImpact(withheldRow);
    expect(resolved.cardinality).toBeNull();
    expect(resolved.source).toBe("withheld");
    expect(resolved.sourceLabel).toBe("Withheld");
  });

  it("does not fabricate from an org-profile override either", () => {
    const resolved = resolveFindingImpact(withheldRow, {
      archetype_overrides: { unknown_dynamic: 9_999 },
    });
    expect(resolved.cardinality).toBeNull();
    expect(resolved.source).toBe("withheld");
  });

  it("still resolves the observed branch when telemetry is present", () => {
    const resolved = resolveFindingImpact({
      ...withheldRow,
      observed_cardinality: 1234,
    });
    expect(resolved.cardinality).toBe(1234);
    expect(resolved.source).toBe("observed");
  });

  it("keeps the legacy default-estimate behaviour for absent fields", () => {
    const resolved = resolveFindingImpact({
      impact_cardinality_archetype: "unknown_dynamic",
    });
    expect(resolved.cardinality).toBe(5_000);
    expect(resolved.source).toBe("default");
  });
});

describe("withResolvedImpact on withheld rows", () => {
  it("annotates display fields with the withheld state and no number", () => {
    const enriched = withResolvedImpact({ ...withheldRow });
    expect(enriched.display_cardinality).toBeNull();
    expect(enriched.display_estimate_source).toBe("withheld");
    expect(enriched.assumed_cardinality).toBeNull();
  });
});

describe("impactCardinality / buildImpactFormula on withheld rows", () => {
  it("impactCardinality returns null, not 0", () => {
    expect(impactCardinality(withheldRow)).toBeNull();
  });

  it("a stated zero stays 0, distinct from withheld", () => {
    expect(
      impactCardinality({ metric_cardinality: 0, assumed_cardinality: 0 }),
    ).toBe(0);
  });

  it("buildImpactFormula states the withhold instead of a fabricated formula", () => {
    const formula = buildImpactFormula(withheldRow);
    expect(formula.cardinality).toBeNull();
    expect(formula.shortText).toBe("Series estimate withheld");
    expect(formula.text).toContain("withheld");
    expect(formula.text).not.toContain("5,000");
  });
});
