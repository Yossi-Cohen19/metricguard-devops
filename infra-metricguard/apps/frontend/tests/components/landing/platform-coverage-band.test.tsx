import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { PlatformCoverageBand } from "@/components/landing/platform-coverage-band";

// Codex round-5 R5-3: extended to the 8 Wave-2.5 live-integrated
// providers. The OTel router (a 9th LCFL surface) is not a standalone
// platform pill — it dispatches platform=otel findings to one of the
// four downstream backends already on this list.
const LIVE = [
  "Datadog",
  "Prometheus",
  "AWS CloudWatch",
  "GCP Cloud Monitoring",
  "Azure Monitor",
  "Mimir",
  "Tempo",
  "SigNoz",
];

describe("<PlatformCoverageBand /> (Spec 3 §4.1 row 10 — demoted)", () => {
  it("renders a Detection Coverage h2 (NOT h1) for SEO heading-order discipline", () => {
    render(<PlatformCoverageBand />);
    const heading = screen.getByRole("heading", { name: /detection coverage/i });
    expect(heading.tagName).toBe("H2");
  });

  it("renders all 36+ platform pills (the source-of-truth list, not a subset)", () => {
    const { container } = render(<PlatformCoverageBand />);
    const pills = container.querySelectorAll("[data-platform-pill]");
    expect(pills.length).toBeGreaterThanOrEqual(36);
  });

  it("tags the 8 live providers with a Live API badge", () => {
    render(<PlatformCoverageBand />);
    for (const provider of LIVE) {
      const pill = screen.getByText(provider).closest("[data-platform-pill]");
      expect(pill?.querySelector("[data-live-api-badge]")).not.toBeNull();
    }
  });
});
