import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { PLATFORMS, COVERAGE_DENSITY, PlatformCoverageBand } from "@/components/landing/platform-coverage-band";

// Codex round-5 R5-3: extended to the 9 Wave-2.5 live-integrated
// providers — 5 Wave-2 (Datadog/Prom/CW/GCP/Azure) plus 4 Wave-2.5
// (Mimir/Tempo/SigNoz/OpenTelemetry router). The OpenTelemetry pill
// represents the router pseudo-vendor that dispatches platform=otel
// findings to whichever downstream backend MG_OTEL_BACKEND selects.
const LIVE = [
  "Datadog",
  "Prometheus",
  "AWS CloudWatch",
  "GCP Cloud Monitoring",
  "Azure Monitor",
  "Mimir",
  "Tempo",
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

  it("tags the 9 live providers with a Live API badge", () => {
    render(<PlatformCoverageBand />);
    for (const provider of LIVE) {
      const pill = screen.getByText(provider).closest("[data-platform-pill]");
      expect(pill?.querySelector("[data-live-api-badge]")).not.toBeNull();
    }
  });
});
