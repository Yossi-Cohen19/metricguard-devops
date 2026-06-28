import { render, screen } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import { RulesTeaserGrid } from "@/components/docs/rules-teaser-grid";
import { DOCS_RULE_PREFIXES } from "@/app/(public)/docs/_data/rule-prefixes";

describe("DOCS_RULE_PREFIXES data shape", () => {
  it("exports exactly 7 entries", () => {
    expect(DOCS_RULE_PREFIXES).toHaveLength(7);
  });

  it.each(DOCS_RULE_PREFIXES)(
    "$id has required fields: id, prefix, label, language, blurb, approxCount, count, href, severityBuckets",
    (rp) => {
      expect(rp.id).toBeTruthy();
      expect(rp.prefix).toBe(rp.id);
      expect(rp.label).toBeTruthy();
      expect(rp.language).toBeTruthy();
      expect(rp.blurb).toBeTruthy();
      expect(typeof rp.approxCount).toBe("number");
      expect(rp.count).toBe(rp.approxCount);
      expect(rp.href).toMatch(/^\/docs\/rules\//);
      expect(rp.severityBuckets).toHaveLength(5);
      expect(rp.severityBuckets.every((n) => typeof n === "number" && n >= 0)).toBe(true);
    },
  );
});

describe("RulesTeaserGrid", () => {
  it("renders 7 cards linking into the /docs/rules index", () => {
    render(<RulesTeaserGrid />);
    const links = screen.getAllByRole("link");
    expect(links).toHaveLength(7);
    for (const link of links) {
      // P9-DOC-013: cards now link to a family anchor on the generated rules
      // index, e.g. /docs/rules#python (Next's <Link> normalizes the trailing
      // slash before the hash). The legacy /docs/rules/<language> routes are
      // dead and no longer asserted.
      expect(link.getAttribute("href")).toMatch(/^\/docs\/rules[/#]/);
    }
  });
});
