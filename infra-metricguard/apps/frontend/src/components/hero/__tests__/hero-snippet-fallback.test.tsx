import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { Hero, type HeroFinding } from "@/components/hero/hero";

vi.mock("@/lib/ticker/sse-client", () => ({
  createTickerClient: () => ({ start: () => {}, stop: () => {} }),
}));

const finding: HeroFinding = {
  id: "f-001",
  file: "smoke/smoke/app/metrics.py",
  line: 0,
  language: "python",
  ruleId: "MG-PY-001",
  code: "",
  dangerVar: "user_id",
  ssaTrace: "user_id → phase2_requests → cardinality risk",
  monthlyCost: 650,
  costMath: "100,000 values x $0.0065/series/mo = $650/mo",
  vendor: "Prometheus",
};

describe("<Hero/> snippet fallback", () => {
  it("renders a graceful fallback instead of an empty code panel", () => {
    render(<Hero variant="happy" finding={finding} totalFindings={1} demoMode={false} />);
    expect(screen.getByLabelText("Hero finding code snippet unavailable")).toBeInTheDocument();
    expect(screen.getByText("Source snippet pending")).toBeInTheDocument();
    expect(screen.queryByLabelText("Hero finding code snippet")).not.toBeInTheDocument();
  });

  it("does not render a misleading :0 line number", () => {
    const { container } = render(
      <Hero variant="happy" finding={finding} totalFindings={1} demoMode={false} />,
    );
    expect(container.textContent).toContain("smoke/smoke/app/metrics.py");
    expect(container.textContent).not.toContain("metrics.py:0");
  });
});
