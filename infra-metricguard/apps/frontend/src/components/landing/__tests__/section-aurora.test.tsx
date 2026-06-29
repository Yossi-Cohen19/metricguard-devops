import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SectionAurora } from "../_ambient/section-aurora";
import { SourceToSinkSection } from "../source-to-sink/source-to-sink-section";

describe("SectionAurora", () => {
  it("renders a decorative aurora layer behind section content", () => {
    render(<SectionAurora />);
    const layer = screen.getByTestId("section-aurora");
    // Decorative only — must not be announced or capture pointer events.
    expect(layer).toHaveAttribute("aria-hidden", "true");
    expect(layer.className).toContain("pointer-events-none");
    // Fills the section at the base layer so the ambient video can sit on top.
    expect(layer.className).toContain("absolute");
    expect(layer.className).toContain("inset-0");
    expect(layer.className).toContain("z-0");
  });

  it("paints the hero emerald/cyan/violet aurora palette as a radial gradient", () => {
    render(<SectionAurora />);
    const layer = screen.getByTestId("section-aurora");
    // Echoes the hero aurora orbs (layout.tsx) so sections below the
    // top-1100px aurora zone read as ambient color, not flat black.
    expect(layer.className).toContain("radial-gradient");
    expect(layer.className).toContain("rgba(16,185,129"); // emerald
    expect(layer.className).toContain("rgba(34,211,238"); // cyan
    expect(layer.className).toContain("rgba(139,92,246"); // violet
  });

  it("fades out at the top and bottom edges so it blends into neighbor sections", () => {
    render(<SectionAurora />);
    const layer = screen.getByTestId("section-aurora");
    // A vertical mask dissolves the glow before the section border, so the
    // section does not read as a hard bright band against its flat-dark
    // neighbors (the "make it smooth" requirement).
    expect(layer.className).toContain("mask-image");
    expect(layer.className).toContain("linear-gradient(to_bottom");
  });
});

describe("SourceToSinkSection layering", () => {
  it("renders the aurora gradient UNDER the ambient video (aurora first in DOM)", () => {
    const { container } = render(<SourceToSinkSection />);
    const aurora = screen.getByTestId("section-aurora");
    const ambient = screen.getByTestId("source-to-sink");
    expect(aurora).toBeInTheDocument();
    expect(ambient).toBeInTheDocument();
    // Equal z-0 siblings paint in DOM order, so the aurora must come before the
    // ambient video for the animation to layer on top of the gradient.
    const order = aurora.compareDocumentPosition(ambient);
    expect(order & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(container).toBeTruthy();
  });
});
