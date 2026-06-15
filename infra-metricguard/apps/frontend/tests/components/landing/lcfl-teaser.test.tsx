import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { LcflTeaser } from "@/components/landing/lcfl-teaser";
import { ScrollReveal } from "@/components/landing/scroll-reveal";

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

describe("<LcflTeaser /> — M3 Task 2 Commit B reveal wiring", () => {
  beforeEach(() => {
    document.documentElement.dataset.snapshot = "true";
  });
  afterEach(() => {
    delete document.documentElement.dataset.snapshot;
  });

  it("renders heading visible at first paint when wrapped in ScrollReveal under snapshot mode", () => {
    const { container } = render(
      <ScrollReveal>
        <LcflTeaser />
      </ScrollReveal>
    );
    // The section has aria-labelledby="lcfl-teaser-heading"; <p id="lcfl-teaser-heading"> is the heading.
    const heading = container.querySelector("#lcfl-teaser-heading");
    expect(heading).toBeInTheDocument();
    expect(heading).toBeVisible();
  });

  it("no ancestor of the heading has opacity:0 in snapshot mode (ScrollReveal short-circuits to plain div)", () => {
    const { container } = render(
      <ScrollReveal>
        <LcflTeaser />
      </ScrollReveal>
    );
    const heading = container.querySelector("#lcfl-teaser-heading");
    let parent: HTMLElement | null = heading as HTMLElement;
    while (parent && parent !== document.body) {
      expect(getComputedStyle(parent).opacity).not.toBe("0");
      parent = parent.parentElement;
    }
  });
});
