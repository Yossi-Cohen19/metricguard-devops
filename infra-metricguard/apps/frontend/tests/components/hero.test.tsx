import { render, screen } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import { Hero } from "@/components/hero/hero";

// Increment 5: Hero mounted GSAP/SSE client islands. Mock them so the
// Increment 4 layout assertions stay isolated.
vi.mock("@/lib/ticker/sse-client", () => ({
  createTickerClient: () => ({ start: () => {}, stop: () => {}, getLastBackoffMs: () => 0 }),
}));
vi.mock("gsap", () => ({
  default: {
    matchMedia: () => ({ add: (_q: string, _cb: () => void) => ({}), revert: () => {} }),
    timeline: () => ({ to: () => ({ repeat: () => ({}) }), fromTo: () => ({}) }),
    to: vi.fn(),
  },
}));

const happy = {
  variant: "happy" as const,
  finding: {
    id: "f_42",
    file: "acme-platform/billing/handlers.go",
    line: 234,
    language: "go",
    ruleId: "MG-GO-SSA-PARAM",
    code: "func handleCharge(user User) {\n  metrics.WithLabel(\"user_id\", user.ID).Inc()\n}",
    dangerVar: "user.ID",
    ssaTrace: "user.ID → labels.user_id → [∞ cardinality]",
    monthlyCost: 650,
    costWithheld: false,
    costMath: "100,000 values x $0.0065/series/mo = $650/mo",
    vendor: "Prometheus",
  },
  totalFindings: 47,
};

describe("Hero", () => {
  it("renders the file:line label, rule pill, dollar amount, and SSA trace (happy path)", () => {
    render(<Hero {...happy} />);
    expect(screen.getByText(/acme-platform\/billing\/handlers\.go:234/)).toBeInTheDocument();
    expect(screen.getAllByText("MG-GO-SSA-PARAM").length).toBeGreaterThan(0);
    expect(screen.getByText(/^650$/)).toBeInTheDocument();
    expect(screen.getByText(/user\.ID → labels\.user_id/)).toBeInTheDocument();
  });

  it("shows the see-all link with the correct count", () => {
    render(<Hero {...happy} />);
    expect(screen.getByRole("link", { name: /see all 47/i })).toHaveAttribute("href", "/findings");
  });

  it("renders the no-scans empty state with the CLI snippet (Spec §5.6)", () => {
    render(<Hero variant="no-scans" />);
    expect(screen.getByText(/run your first scan/i)).toBeInTheDocument();
    expect(screen.getByText("metricguard scan .")).toBeInTheDocument();
  });

  it("renders the all-clean state without achieved-savings claims (Spec §5.6)", () => {
    render(<Hero variant="all-clean" lastScanRelative="2h ago" />);
    expect(screen.getByText(/no active cardinality debt/i)).toBeInTheDocument();
    // Lane 44 addendum, Yossi ruling 2026-07-06: remove the all-clean
    // "Saved quarter" achieved-savings claim family.
    expect(screen.queryByText(/saved quarter/i)).toBeNull();
    expect(screen.queryByText(/\$12,340/i)).toBeNull();
    expect(screen.getByText(/active waste/i)).toBeInTheDocument();
    expect(screen.getByText(/\$0/i)).toBeInTheDocument();
  });

  it("applies the mobile single-column layout class (Spec §5.6)", () => {
    const { container } = render(<Hero {...happy} />);
    expect(container.querySelector("[data-hero-grid]")?.className).toMatch(/grid-cols-1/);
  });
});
