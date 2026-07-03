import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { PLATFORMS, COVERAGE_DENSITY, PlatformCoverageBand } from "@/components/landing/platform-coverage-band";
import { LANGUAGE_COVERAGE } from "@/lib/marketing/language-coverage";

// Live-cardinality providers: 5 dashboard-managed connectors
// (Datadog/Prom/CW/GCP/Azure) plus 4 scanner-side Wave-2.5 OTel-routed
// surfaces (Mimir/Tempo/SigNoz/OpenTelemetry router). The OpenTelemetry
// pill represents the router pseudo-vendor that dispatches platform=otel
// findings to whichever downstream backend MG_OTEL_BACKEND selects.
const LIVE = [
  "Datadog",
  "Prometheus",
  "AWS CloudWatch",
  "GCP Cloud Monitoring",
  "Azure Monitor",
  "Grafana Mimir",
  "Grafana Tempo",
  "SigNoz",
  "OpenTelemetry",
];

// M3 Task 0 — platform list reconciled against CLAUDE.md L20.
// CLAUDE.md explicitly marks 5 vendors as "Not detected" or "Intentionally
// removed": OpenObserve, Vector SDKs, Fluent Bit SDKs, Lightstep, Segment.io.
// Removing them brings PLATFORMS.length to exactly 40.
const REMOVED_VENDORS = ["OpenObserve", "Vector", "Fluent Bit", "Lightstep", "Segment"] as const;

describe("PLATFORMS array — M3 Task 0 reconciliation vs CLAUDE.md L20", () => {
  it("contains exactly 40 verified platforms", () => {
    expect(PLATFORMS.length).toBe(40);
  });

  it.each(REMOVED_VENDORS)("does NOT include the non-detected vendor %s", (vendor) => {
    expect(PLATFORMS).not.toContain(vendor);
  });

  it.each(REMOVED_VENDORS)("does NOT include the non-detected vendor %s in COVERAGE_DENSITY", (vendor) => {
    expect(COVERAGE_DENSITY).not.toHaveProperty(vendor);
  });
});

describe("<PlatformCoverageBand /> — M3 Task 3 fill/race animation", () => {
  beforeEach(() => {
    document.documentElement.dataset.snapshot = "true";
  });

  afterEach(() => {
    delete document.documentElement.dataset.snapshot;
  });

  it("LANGUAGE_COVERAGE contains exactly 22 entries (M3 literal invariant)", () => {
    expect(LANGUAGE_COVERAGE.length).toBe(22);
  });

  it("renders exactly 22 coverage rows", () => {
    const { container } = render(<PlatformCoverageBand />);
    const rows = container.querySelectorAll("[data-testid='coverage-row']");
    expect(rows).toHaveLength(22);
  });

  it("renders exactly 40 platform pills (post-Task-0 reconciliation)", () => {
    const { container } = render(<PlatformCoverageBand />);
    const pills = container.querySelectorAll("[data-platform-pill]");
    expect(pills).toHaveLength(40);
  });

  it("renders all coverage bars at their final width (non-zero, ≤100%) in snapshot mode at first paint", () => {
    const { container } = render(<PlatformCoverageBand />);
    const bars = container.querySelectorAll<HTMLElement>("[data-testid='coverage-bar']");
    expect(bars).toHaveLength(22);
    for (const bar of bars) {
      const widthStyle = bar.style.width;
      expect(widthStyle).toMatch(/^\d+(\.\d+)?%$/);
      const widthPct = parseFloat(widthStyle);
      expect(widthPct).toBeGreaterThan(0);
      expect(widthPct).toBeLessThanOrEqual(100);
    }
  });

  it("exposes [data-testid='coverage-chart'] with data-revealed='true' for e2e parity", () => {
    const { container } = render(<PlatformCoverageBand />);
    const chart = container.querySelector("[data-testid='coverage-chart']");
    expect(chart).not.toBeNull();
    expect(chart?.getAttribute("data-revealed")).toBe("true");
  });
});

describe("<PlatformCoverageBand /> (Spec 3 §4.1 row 10 — demoted)", () => {
  it("renders the 'From source code to metric sink.' h2 (NOT h1) for SEO heading-order discipline", () => {
    render(<PlatformCoverageBand />);
    const heading = screen.getByRole("heading", { name: /from source code to metric sink/i });
    expect(heading.tagName).toBe("H2");
  });

  it("renders all 36+ platform pills (the source-of-truth list, not a subset)", () => {
    const { container } = render(<PlatformCoverageBand />);
    const pills = container.querySelectorAll("[data-platform-pill]");
    expect(pills.length).toBeGreaterThanOrEqual(36);
  });

  it("tags the 9 live-cardinality providers with a Live API badge", () => {
    render(<PlatformCoverageBand />);
    for (const provider of LIVE) {
      const pill = screen.getByText(provider).closest("[data-platform-pill]");
      expect(pill?.querySelector("[data-live-api-badge]")).not.toBeNull();
    }
  });
});
