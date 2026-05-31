import { render, screen } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import { RiskStrip } from "@/components/strips/risk-strip";

describe("RiskStrip (Spec §6.1)", () => {
  it("renders 4 cells: Risk Grade, Policy Pass Rate, Saved This Quarter, Active Findings", () => {
    render(
      <RiskStrip
        grade="B" gradeDelta={+1}
        policyPassRate={0.87} policyPassDelta={+0.02}
        savedThisQuarter={48_320} shippedFixes={31}
        activeFindings={47} activeFindingsDelta={-8}
      />,
    );
    expect(screen.getByText("B")).toBeInTheDocument();
    expect(screen.getByText(/87%/)).toBeInTheDocument();
    expect(screen.getByText(/48,320/)).toBeInTheDocument();
    expect(screen.getByText("47")).toBeInTheDocument();
  });

  it("renders deltas with JetBrains Mono / font-mono class", () => {
    const { container } = render(
      <RiskStrip grade="A" gradeDelta={0} policyPassRate={1} policyPassDelta={0}
        savedThisQuarter={0} shippedFixes={0} activeFindings={0} activeFindingsDelta={0} />,
    );
    const deltas = container.querySelectorAll("[data-mg-delta]");
    expect(deltas.length).toBeGreaterThanOrEqual(3);
    deltas.forEach((el) => expect(el.className).toMatch(/font-mono/));
  });
});
