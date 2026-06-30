import { render, screen } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import { LIVE_API_VENDORS } from "@/app/(public)/docs/_data/live-api-vendors";
import { VendorTabs } from "@/components/docs/vendor-tabs.client";

describe("LIVE_API_VENDORS", () => {
  it("contains the 5 dashboard-managed LCFL vendors + 4 scanner-side OTel-routed vendors in order", () => {
    // Codex round-2 D2: pre-Wave-2.5 the list had exactly 5 vendors.
    // Wave-2.5 added Grafana Mimir / Tempo / SigNoz + the OTel router
    // pseudo-vendor (which is documented as a routing meta-config that
    // points at one of the three concrete backends above). Migration 030
    // accepts these 4 strings at the schema layer; the dashboard-managed
    // LCFL env export still materializes only the first five providers.
    expect(LIVE_API_VENDORS.map(v => v.id)).toEqual([
      "datadog", "prometheus", "aws", "gcp", "azure",
      "mimir", "tempo", "signoz", "otel",
    ]);
  });
  it.each(LIVE_API_VENDORS)("vendor $id has env vars, outbound URL, and cURL snippet", (v) => {
    expect(v.envVars.length).toBeGreaterThan(0);
    expect(typeof v.outboundUrl).toBe("string");
    expect(v.outboundUrl.length).toBeGreaterThan(0);
    expect(typeof v.curl).toBe("string");
    // OTel router cURL starts with a `#` comment explaining that OTLP
    // is push-only; all other vendor cURL probes start with `curl `.
    if (v.id === "otel") {
      expect(v.curl).toMatch(/push-only/i);
    } else {
      expect(v.curl).toMatch(/^curl /);
    }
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
