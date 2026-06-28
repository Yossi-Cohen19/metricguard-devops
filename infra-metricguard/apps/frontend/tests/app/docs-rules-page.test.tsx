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
  });

  it("renders an anchor for every family (first + last rule sampled)", () => {
    // Completeness of the data set is guaranteed by the Python drift test
    // (tests/test_rules_docs_export.py). Here we prove the page maps each
    // family's data onto resolvable anchors without scanning all ~2.1k rows.
    const { container } = render(<RulesPage />);
    for (const fam of rulesData.families) {
      expect(container.querySelector(`#${CSS.escape(fam.id)}`), `family ${fam.id}`).toBeTruthy();
      const sample = [fam.rules[0], fam.rules[fam.rules.length - 1]].filter(Boolean);
      for (const rule of sample) {
        expect(
          container.querySelector(`#${CSS.escape(rule.anchor)}`),
          `missing anchor for ${rule.id}`,
        ).toBeTruthy();
      }
    }
  });
});
