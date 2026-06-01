import { render, screen } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import { LIVE_API_VENDORS } from "@/app/(public)/docs/_data/live-api-vendors";
import { VendorTabs } from "@/components/docs/vendor-tabs.client";

describe("LIVE_API_VENDORS", () => {
  it("contains exactly the 5 spec'd vendors in order", () => {
    expect(LIVE_API_VENDORS.map(v => v.id)).toEqual([
      "datadog", "prometheus", "aws", "gcp", "azure",
    ]);
  });
  it.each(LIVE_API_VENDORS)("vendor $id has env vars, outbound URL, and cURL snippet", (v) => {
    expect(v.envVars.length).toBeGreaterThan(0);
    expect(typeof v.outboundUrl).toBe("string");
    expect(v.outboundUrl.length).toBeGreaterThan(0);
    expect(typeof v.curl).toBe("string");
    expect(v.curl).toMatch(/^curl /);
  });
  it("renders every vendor LABEL into the DOM when used inside VendorTabs (SEO)", () => {
    const tabs = LIVE_API_VENDORS.map(v => ({
      id: v.id, label: v.label, panel: <p>panel-{v.id}</p>,
    }));
    render(<VendorTabs sectionId="live-api" tabs={tabs} />);
    for (const v of LIVE_API_VENDORS) {
      expect(screen.getByRole("tab", { name: v.label })).toBeInTheDocument();
    }
  });
});
