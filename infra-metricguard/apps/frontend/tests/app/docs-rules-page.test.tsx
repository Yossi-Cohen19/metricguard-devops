import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import RulesPage from "@/app/(public)/docs/rules/page";
import rulesData from "@/app/(public)/docs/_data/rules.generated.json";

describe("/docs/rules page", () => {
  it("renders the top #rules anchor", () => {
    const { container } = render(<RulesPage />);
    expect(container.querySelector("#rules")).toBeTruthy();
  });

  it("renders the required per-rule anchors", () => {
    const { container } = render(<RulesPage />);
    // Concrete P9-DOC-013 sample (Rust) + the code-emitted wrapper heuristic.
    expect(container.querySelector("#mg-rs-005")).toBeTruthy();
    expect(container.querySelector("#mg-wrapper-call")).toBeTruthy();
    expect(container.querySelector("#mg-py-001")).toBeTruthy();
  });

  it("renders a family anchor that teaser links target", () => {
    const { container } = render(<RulesPage />);
    expect(container.querySelector("#python")).toBeTruthy();
    expect(container.querySelector("#rust")).toBeTruthy();
    expect(container.querySelector("#json")).toBeTruthy();
  });

  it("renders a resolvable anchor for every catalog rule", () => {
    const { container } = render(<RulesPage />);
    const renderedIds = new Set(
      Array.from(container.querySelectorAll("[id]"), (node) => node.id),
    );
    for (const fam of rulesData.families) {
      expect(renderedIds.has(fam.id), `family ${fam.id}`).toBe(true);
      for (const rule of fam.rules) {
        expect(renderedIds.has(rule.anchor), `missing anchor for ${rule.id}`).toBe(true);
      }
    }
  });

  it("does not render duplicate ids", () => {
    const { container } = render(<RulesPage />);
    const ids = Array.from(container.querySelectorAll("[id]"), (node) => node.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("explains fixed and evidence-based severity without claiming a false default", () => {
    const { container, getAllByText } = render(<RulesPage />);
    expect(getAllByText("Evidence-based").length).toBeGreaterThan(0);
    expect(container.textContent).not.toContain("Default severity");
    expect(container.querySelector('[aria-label="Rule severity: critical"]')).toBeTruthy();
    expect(
      container.querySelector(
        '[aria-label="Severity is assigned from the evidence detected at scan time."]',
      ),
    ).toBeTruthy();
  });
});
