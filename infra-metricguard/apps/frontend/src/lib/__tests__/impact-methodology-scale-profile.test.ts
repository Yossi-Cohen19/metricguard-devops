import { describe, expect, it } from "vitest";

import {
  effectiveArchetypeCardinality,
  resolveFindingImpact,
  withResolvedImpact,
  type OrgScaleProfile,
} from "@/lib/impact-methodology";

const baseFinding = {
  estimated_monthly_cost: 650,
  assumed_cardinality: 100_000,
  metric_cardinality: 100_000,
  impact_cardinality_archetype: "user_id",
  impact_unit_price_usd: 0.0065,
  impact_platform: "prometheus",
  label_name: "user_id",
};

describe("impact methodology scale profile resolver", () => {
  it("uses the scan-embedded default when no profile value applies", () => {
    const resolved = resolveFindingImpact(baseFinding, {});

    expect(resolved.source).toBe("default");
    expect(resolved.cardinality).toBe(100_000);
    expect(resolved.monthlyCostUsd).toBe(650);
    expect(resolved.cardinalitySource).toBe("user_id archetype default");
  });

  it("derives common identity archetypes from registered users", () => {
    const profile: OrgScaleProfile = { registered_users: 250_000 };

    const user = resolveFindingImpact(baseFinding, profile);
    const session = resolveFindingImpact(
      { ...baseFinding, impact_cardinality_archetype: "session_id" },
      profile,
    );

    expect(user.source).toBe("customized");
    expect(user.cardinality).toBe(250_000);
    expect(user.monthlyCostUsd).toBe(1625);
    expect(user.cardinalitySource).toBe("registered_users");

    expect(session.source).toBe("customized");
    expect(session.cardinality).toBe(625_000);
    expect(session.cardinalitySource).toBe("registered_users x 2.5");
  });

  it("lets per-archetype overrides beat friendly derivation", () => {
    const profile: OrgScaleProfile = {
      registered_users: 250_000,
      archetype_overrides: { user_id: 42_000 },
    };

    const resolved = resolveFindingImpact(baseFinding, profile);

    expect(resolved.source).toBe("customized");
    expect(resolved.cardinality).toBe(42_000);
    expect(resolved.monthlyCostUsd).toBe(273);
    expect(resolved.cardinalitySource).toBe("user_id override");
  });

  it("observed cardinality wins over overrides and friendly profile values", () => {
    const resolved = resolveFindingImpact(
      {
        ...baseFinding,
        observed_cardinality: 17,
        observed_provider: "datadog",
        observed_window: "7d",
      },
      {
        registered_users: 250_000,
        archetype_overrides: { user_id: 42_000 },
      },
    );

    expect(resolved.source).toBe("observed");
    expect(resolved.cardinality).toBe(17);
    expect(resolved.monthlyCostUsd).toBeCloseTo(0.1105);
    expect(resolved.cardinalitySource).toBe("live telemetry via datadog over 7d");
  });

  it("annotates findings with display source fields without mutating the input", () => {
    const enriched = withResolvedImpact(baseFinding, { tenants: 99 });

    expect(enriched).not.toBe(baseFinding);
    expect(enriched.display_estimate_source).toBe("default");
    expect(enriched.display_cardinality).toBe(100_000);
    expect(baseFinding).not.toHaveProperty("display_cardinality");
  });

  it("reports effective advanced-row values for settings preview", () => {
    expect(effectiveArchetypeCardinality("tenant_id", { tenants: 123 })).toEqual({
      value: 123,
      source: "derived",
      label: "derived from tenants",
    });
    expect(
      effectiveArchetypeCardinality("tenant_id", {
        tenants: 123,
        archetype_overrides: { tenant_id: 9 },
      }),
    ).toEqual({
      value: 9,
      source: "override",
      label: "overridden",
    });
  });
});
