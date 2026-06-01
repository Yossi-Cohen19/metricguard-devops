import { render, screen, fireEvent, act } from "@testing-library/react";
import { describe, it, expect, beforeEach } from "vitest";
import { VendorTabs } from "@/components/docs/vendor-tabs.client";

const TABS = [
  { id: "datadog", label: "Datadog", panel: <p>dd panel</p> },
  { id: "prometheus", label: "Prometheus", panel: <p>prom panel</p> },
  { id: "aws", label: "AWS", panel: <p>aws panel</p> },
];

describe("VendorTabs", () => {
  beforeEach(() => { window.location.hash = ""; });
  it("renders one tablist with all labels", () => {
    render(<VendorTabs sectionId="live-api" tabs={TABS} />);
    expect(screen.getAllByRole("tab")).toHaveLength(3);
    expect(screen.getByRole("tablist")).toBeInTheDocument();
  });
  it("selects first tab by default and links panel via aria-labelledby", () => {
    render(<VendorTabs sectionId="live-api" tabs={TABS} />);
    const first = screen.getByRole("tab", { name: "Datadog" });
    expect(first).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel")).toHaveAttribute("aria-labelledby", first.id);
  });
  it("ArrowRight moves selection to the next tab", () => {
    render(<VendorTabs sectionId="live-api" tabs={TABS} />);
    const first = screen.getByRole("tab", { name: "Datadog" });
    first.focus();
    fireEvent.keyDown(first, { key: "ArrowRight" });
    expect(screen.getByRole("tab", { name: "Prometheus" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("prom panel")).toBeVisible();
  });
  it("clicking a tab updates window.location.hash to #<section>/<tab>", () => {
    render(<VendorTabs sectionId="live-api" tabs={TABS} />);
    fireEvent.click(screen.getByRole("tab", { name: "AWS" }));
    expect(window.location.hash).toBe("#live-api/aws");
  });
  it("honors deep-link hash on mount", () => {
    window.location.hash = "#live-api/prometheus";
    render(<VendorTabs sectionId="live-api" tabs={TABS} />);
    expect(screen.getByRole("tab", { name: "Prometheus" })).toHaveAttribute("aria-selected", "true");
  });
});
