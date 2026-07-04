import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { describe, expect, it } from "vitest";
import { FindingClassificationBadge } from "../finding-classification-badge";

describe("FindingClassificationBadge", () => {
  it("renders human classifier labels with gate context when requested", () => {
    render(
      <FindingClassificationBadge
        classification="TRUE_DANGER"
        matchedGate="ssa_validated"
        showGate
      />,
    );

    const badge = screen.getByTestId("finding-classification-badge");
    expect(badge).toHaveTextContent("True danger · SSA validated gate");
    expect(badge).toHaveAttribute("data-classification", "TRUE_DANGER");
  });

  it("renders missing classifier data as a muted unclassified badge", () => {
    render(<FindingClassificationBadge />);

    const badge = screen.getByTestId("finding-classification-badge");
    expect(badge).toHaveTextContent("Unclassified");
    expect(badge).toHaveAttribute("data-classification", "UNCLASSIFIED");
    expect(badge.className).toContain("text-muted-foreground");
  });
});
