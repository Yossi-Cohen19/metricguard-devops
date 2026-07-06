import { render, screen } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import { RiskStrip } from "@/components/strips/risk-strip";

describe("RiskStrip (Spec §6.1)", () => {
  it("renders 3 cells: Portfolio Risk Grade, Policy Gate, Open Risk Items", () => {
    render(
      <RiskStrip
        grade="B" gradeDelta={+1}
        policyPassRate={0.87} policyPassDelta={+0.02}
        activeFindings={47} activeFindingsDelta={-8}
      />,
    );
    expect(screen.getByText("B")).toBeInTheDocument();
    expect(screen.getByText(/87%/)).toBeInTheDocument();
    // Lane 41 directive (2026-07-06): Waste Avoided is an unclaimable
    // modeled number, so the tile must not render.
    expect(screen.queryByText("Waste Avoided")).not.toBeInTheDocument();
    expect(screen.getByText("47")).toBeInTheDocument();
  });

  it("renders deltas with JetBrains Mono / font-mono class", () => {
    const { container } = render(
      <RiskStrip grade="A" gradeDelta={0} policyPassRate={1} policyPassDelta={0}
        activeFindings={0} activeFindingsDelta={0} />,
    );
    const deltas = container.querySelectorAll("[data-mg-delta]");
    expect(deltas.length).toBeGreaterThanOrEqual(3);
    deltas.forEach((el) => expect(el.className).toMatch(/font-mono/));
  });
});
