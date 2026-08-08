import { beforeAll, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { Hero, type HeroFinding } from "@/components/hero/hero";

vi.mock("@/lib/ticker/sse-client", () => ({
  createTickerClient: () => ({ start: () => {}, stop: () => {} }),
}));

beforeAll(() => {
  if (typeof globalThis.matchMedia !== "function") {
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: () => ({
        matches: false,
        media: "",
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      }),
    });
  }
});

function makeFinding(overrides: Partial<HeroFinding> = {}): HeroFinding {
  return {
    id: "finding-1",
    file: "checkout-api/internal/metrics/orders.go",
    line: 42,
    language: "go",
    ruleId: "MG-GO-SSA-004",
    code: "checkoutRequests.WithLabelValues(userID).Inc()",
    dangerVar: "userID",
    ssaTrace: "userID -> checkout_requests_total -> cardinality risk",
    monthlyCost: 650,
    costWithheld: false,
    costMath: "100,000 values x $0.0065/series/mo = $650/mo",
    vendor: "Prometheus",
    classification: "TRUE_DANGER",
    ssaSink: "prometheus.CounterVec.WithLabelValues",
    matchedGate: "go_ssa",
    category: "unbounded_label",
    labelName: "user_id",
    metricName: "checkout_requests_total",
    traceSteps: ["gin.Context.Query(\"user_id\")", "userID", "WithLabelValues(userID)"],
    ...overrides,
  };
}

describe("<Hero /> findings-pipeline UX", () => {
  it("renders the one-finding spotlight without the old connector beam", () => {
    const finding = makeFinding({ estimateSource: "customized", estimateSourceLabel: "Customized" });
    const { container } = render(
      <Hero variant="happy" finding={finding} totalFindings={1} />,
    );

    expect(screen.getByTestId("hero-region")).toHaveAttribute("data-hero-count", "single");
    expect(screen.getByTestId("hero-code-frame").className).not.toContain("min-h-[250px]");
    expect(container.querySelector('[data-testid="hero-beam"]')).toBeNull();
    expect(screen.queryByRole("link", { name: /see all 1/i })).not.toBeInTheDocument();
    expect(screen.getByTestId("hero-trace-flow")).toHaveTextContent("Detection");
    expect(screen.getByTestId("hero-trace-flow")).toHaveTextContent("Classification");
    expect(screen.getByTestId("hero-trace-flow")).toHaveTextContent("Metric sink");
    expect(screen.getByTestId("hero-evidence-chips")).toHaveTextContent("Label");
    expect(screen.getByTestId("hero-evidence-chips")).toHaveTextContent("checkout_requests_total");
    expect(screen.getByText("Deterministic trace")).toBeInTheDocument();
    expect(screen.getByText("Customized")).toBeInTheDocument();
    expect(container.querySelector('[class*="bg-[size:44px_44px]"]')).toBeNull();
  });

  it("shows a ranked findings rail when multiple spotlight findings are present", () => {
    const active = makeFinding({ id: "finding-2", monthlyCost: 12_000, ruleId: "MG-PY-001" });
    const rankedFindings = [
      makeFinding({ id: "finding-1", monthlyCost: 5_000, ruleId: "MG-GO-SSA-004", vendor: "Datadog", costMath: "100,000 values x $0.05/series/mo = $5,000/mo" }),
      active,
      makeFinding({ id: "finding-3", monthlyCost: 4_800, ruleId: "MG-TS-SSA-007" }),
    ];

    render(
      <Hero
        variant="happy"
        finding={active}
        rankedFindings={rankedFindings}
        totalFindings={rankedFindings.length}
      />,
    );

    const rail = screen.getByTestId("hero-ranked-findings");
    expect(screen.getByTestId("hero-region")).toHaveAttribute("data-hero-count", "multiple");
    expect(rail).toHaveTextContent("Ranked findings");
    expect(rail).toHaveTextContent("1/3");
    expect(rail.textContent).toMatch(/MG-GO-SSA-004[\s\S]*\$5,000/);
    expect(rail.textContent).toMatch(/MG-PY-001[\s\S]*\$12,000/);
  });
});
