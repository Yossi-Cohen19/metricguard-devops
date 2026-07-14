import { describe, it, expect } from "vitest";
import { OUTPUT_FORMATS } from "@/app/(public)/docs/_data/output-formats";
import { CI_RECIPES } from "@/app/(public)/docs/_data/ci-recipes";

describe("OUTPUT_FORMATS", () => {
  it("contains exactly: json, sarif, junit (--format table removed 2026-06-14)", () => {
    expect(OUTPUT_FORMATS.map(o => o.id)).toEqual(["json", "sarif", "junit"]);
  });
  it.each(OUTPUT_FORMATS)("format $id has command + description", (f) => {
    expect(f.command).toMatch(/^metricguard scan/);
    expect(f.description.length).toBeGreaterThan(20);
  });
});

describe("CI_RECIPES", () => {
  it("contains the two GitHub plans and five additional CI systems", () => {
    expect(CI_RECIPES.map(c => c.id)).toEqual([
      "github-credits", "github-enterprise", "gitlab", "jenkins", "precommit", "azure", "circleci",
    ]);
  });
  it.each(CI_RECIPES)("recipe $id ships a non-empty YAML/script", (c) => {
    expect(c.snippet.length).toBeGreaterThan(40);
    expect(c.filename.length).toBeGreaterThan(0);
    expect(c.provisional).toBe(true);
  });
});
