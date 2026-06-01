import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { LcflTeaser } from "@/components/landing/lcfl-teaser";

describe("<LcflTeaser /> (Spec 3 §4.5)", () => {
  it("renders the Connect-Datadog-or-Prometheus headline", () => {
    render(<LcflTeaser />);
    expect(
      screen.getByText(/connect datadog or prometheus/i, { selector: "strong" })
    ).toBeInTheDocument();
  });

  it("deep-links to /docs#live-api", () => {
    render(<LcflTeaser />);
    const link = screen.getByRole("link", { name: /learn how/i });
    expect(link).toHaveAttribute("href", "/docs#live-api");
  });

  it("shows an Enterprise opt-in pill", () => {
    render(<LcflTeaser />);
    expect(screen.getByText(/enterprise/i, { selector: "span" })).toBeInTheDocument();
  });

  it("is pure markup (no `use client` hint via onClick handlers leaked through)", () => {
    const { container } = render(<LcflTeaser />);
    expect(container.querySelector("[onclick]")).toBeNull();
  });
});
