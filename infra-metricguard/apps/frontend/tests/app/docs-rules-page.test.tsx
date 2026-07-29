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

  // The evidence-based badge's accessible description was reworded on the page
  // to say explicitly that the analyzer assigns severity at scan time rather
  // than the rule pack fixing it; this spec still pinned the earlier sentence
  // and had been failing on it. Pinned to the shipped wording, with the other
  // assertions (badge present, no false "Default severity" claim, fixed
  // severities still labelled) unchanged.
  it("explains fixed and evidence-based severity without claiming a false default", () => {
    const { container, getAllByText } = render(<RulesPage />);
    expect(getAllByText("Evidence-based").length).toBeGreaterThan(0);
    expect(container.textContent).not.toContain("Default severity");
    expect(container.querySelector('[aria-label="Rule severity: critical"]')).toBeTruthy();
    expect(
      container.querySelector(
        '[aria-label="Severity for this rule is assigned by the analyzer at scan time rather than fixed in the rule pack."]',
      ),
    ).toBeTruthy();
  });

  it("explains why the catalog total exceeds the published pattern-rule count", () => {
    const { container } = render(<RulesPage />);
    const text = container.textContent ?? "";
    expect(text).toContain(rulesData.ruleCount.toLocaleString());
    expect(text).toContain("counts every addressable rule identifier");
    expect(text).toContain("emitted programmatically");
  });
});
