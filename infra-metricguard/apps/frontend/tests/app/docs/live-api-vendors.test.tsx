import { render, screen } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import { LIVE_API_VENDORS } from "@/app/(public)/docs/_data/live-api-vendors";
import { VendorTabs } from "@/components/docs/vendor-tabs.client";

describe("LIVE_API_VENDORS", () => {
  it("contains the 8 dashboard-managed LCFL backends + the OTel router in order", () => {
    // Codex round-2 D2: pre-Wave-2.5 the list had exactly 5 vendors.
    // Wave-2.5 added Grafana Mimir / Tempo / SigNoz + the OTel router
    // pseudo-vendor (which is documented as a routing meta-config that
    // points at one of the three concrete backends above). Dashboard-managed
    // LCFL env export now materializes all eight concrete backends.
    expect(LIVE_API_VENDORS.map(v => v.id)).toEqual([
      "datadog", "prometheus", "aws", "gcp", "azure",
      "mimir", "tempo", "signoz", "otel",
    ]);
  });
  it.each(LIVE_API_VENDORS)("vendor $id has env vars, outbound URL, and request shape", (v) => {
    expect(v.envVars.length).toBeGreaterThan(0);
    expect(typeof v.outboundUrl).toBe("string");
    expect(v.outboundUrl.length).toBeGreaterThan(0);
    expect(typeof v.requestShape).toBe("string");
    if (v.id === "otel") {
      expect(v.requestShape).toMatch(/Local setup example/i);
    } else if (v.id === "aws") {
      expect(v.requestShape).toMatch(/^aws cloudwatch list-metrics/);
    } else {
      expect(v.requestShape).toMatch(/^curl /);
    }
  });
  it("matches the current Datadog, GCP, SigNoz, Tempo, and OTel contracts", () => {
    const byId = Object.fromEntries(LIVE_API_VENDORS.map((vendor) => [vendor.id, vendor]));

    expect(byId.datadog.outboundUrl).toContain("/all-tags");
    expect(byId.datadog.requestShape).toContain("window%5Bseconds%5D");
    expect(byId.datadog.requestShape).not.toContain("tag-cardinalities");
    expect(byId.aws.requestShape).toContain("--recently-active PT3H");
    expect(byId.aws.requestShape).not.toContain("AWS_SECRET_ACCESS_KEY");
    expect(String(byId.aws.notes)).toContain("standard credential chain");
    expect(byId.gcp.requestShape).toContain("/prometheus/api/v1/label/user_id/values");
    expect(String(byId.gcp.notes)).toContain("timeSeries.list");
    expect(byId.signoz.requestShape).toContain('"type":"promql"');
    expect(byId.signoz.requestShape).not.toContain("builder_query");
    expect(byId.signoz.requestShape).not.toContain("count_distinct");
    expect(String(byId.tempo.notes)).toContain("local-blocks");
    expect(String(byId.tempo.notes)).toContain("backend query window");
    expect(String(byId.otel.notes)).toContain("router, not a separate query service");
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
