import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { describe, expect, it } from "vitest";
import type { FindingSummary } from "@/lib/api";
import { FindingsHeader } from "../findings-header";

function finding(
  id: string,
  classification: string | undefined,
  cost: number,
  status = "open",
): FindingSummary {
  return {
    id,
    rule_id: `MG-TEST-${id}`,
    severity: "critical",
    message: "test finding",
    repository: "repo",
    file_path: "metrics.go",
    confidence: 0.9,
    estimated_monthly_cost: cost,
    cost_withheld: false,
    status,
    owner: "@team",
    fingerprint: `fp-${id}`,
    category: "DYNAMIC_LABEL_VALUE",
    created_at: "2026-07-04T00:00:00Z",
    classification,
  };
}

describe("FindingsHeader", () => {
  it("summarizes open cost by classifier bucket", () => {
    render(
      <FindingsHeader
        findings={[
          finding("1", "TRUE_DANGER", 1200),
          finding("2", "needs_review", 300),
          finding("3", undefined, 100),
          finding("4", "TRUE_DANGER", 9000, "resolved"),
        ]}
      />,
    );

    expect(screen.getByTestId("findings-header-meta-open")).toHaveTextContent("3 open issues");
    expect(screen.getByTestId("findings-header-meta-lines")).toHaveTextContent("3 lines");
    expect(screen.getByTestId("findings-header-meta-dollars")).toHaveTextContent(
      "$1,600/mo at risk",
    );
    expect(screen.getByTestId("findings-header-meta-classification-true_danger"))
      .toHaveTextContent("1 true danger");
    expect(screen.getByTestId("findings-header-meta-classification-needs_review"))
      .toHaveTextContent("1 needs review");
    expect(screen.getByTestId("findings-header-meta-classification-unclassified"))
      .toHaveTextContent("1 unclassified");
  });
});
