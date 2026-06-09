import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { LcflTeaser } from "@/components/landing/lcfl-teaser";

describe("<LcflTeaser /> (Spec 3 §4.5)", () => {
  it("renders the inline-bold opt-in safety headline", () => {
    render(<LcflTeaser />);
    expect(
      screen.getByText(/connect live telemetry, only when you opt in/i, { selector: "strong" })
    ).toBeInTheDocument();
  });

  it("deep-links to /docs#live-api", () => {
    render(<LcflTeaser />);
    const link = screen.getByRole("link", { name: /learn how/i });
    expect(link).toHaveAttribute("href", "/docs#live-api");
  });

  it("shows an Enterprise opt-in pill", () => {
    render(<LcflTeaser />);
    // 2026-06-09 rewrite — body copy now also contains "Enterprise customers"
    // so anchor on the pill's unique exact text rather than a loose /enterprise/i.
    expect(
      screen.getByText(/^enterprise · opt-in per vendor$/i, { selector: "span" })
    ).toBeInTheDocument();
  });

  it("is pure markup (no `use client` hint via onClick handlers leaked through)", () => {
    const { container } = render(<LcflTeaser />);
    expect(container.querySelector("[onclick]")).toBeNull();
  });
});
