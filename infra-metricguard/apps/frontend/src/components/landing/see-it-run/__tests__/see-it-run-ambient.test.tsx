import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { SeeItRunAmbient } from "../see-it-run-ambient.client";

// Mirrors hero-ambient.test.tsx: drive the three gates via location.search +
// a matchMedia mock and assert which branch (null / poster / video) renders.

function setSearch(search: string) {
  const url = new URL(`http://localhost/${search}`);
  Object.defineProperty(window, "location", {
    configurable: true,
    value: { ...window.location, search: url.search },
  });
}

function setReducedMotion(matches: boolean) {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: query.includes("prefers-reduced-motion") ? matches : false,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

describe("SeeItRunAmbient", () => {
  beforeEach(() => {
    setSearch("");
    setReducedMotion(false);
  });
  afterEach(() => {
    setSearch("");
  });

  it("renders the <video> by default", () => {
    render(<SeeItRunAmbient />);
    expect(screen.getByTestId("see-it-run-ambient-video")).toBeInTheDocument();
    expect(screen.queryByTestId("see-it-run-ambient-poster")).not.toBeInTheDocument();
  });

  it("renders nothing when ?ambient=off", () => {
    setSearch("?ambient=off");
    render(<SeeItRunAmbient />);
    expect(screen.queryByTestId("see-it-run-ambient")).not.toBeInTheDocument();
  });

  it("renders POSTER only when ?snapshot=true", () => {
    setSearch("?snapshot=true");
    render(<SeeItRunAmbient />);
    expect(screen.getByTestId("see-it-run-ambient-poster")).toBeInTheDocument();
    expect(screen.queryByTestId("see-it-run-ambient-video")).not.toBeInTheDocument();
  });

  it("renders POSTER only under prefers-reduced-motion: reduce", () => {
    setReducedMotion(true);
    render(<SeeItRunAmbient />);
    expect(screen.getByTestId("see-it-run-ambient-poster")).toBeInTheDocument();
    expect(screen.queryByTestId("see-it-run-ambient-video")).not.toBeInTheDocument();
  });

  it("is decorative — pointer-events disabled, behind content (z-0), aria-hidden, deep opacity", () => {
    render(<SeeItRunAmbient />);
    const el = screen.getByTestId("see-it-run-ambient");
    expect(el).toHaveClass("pointer-events-none");
    expect(el).toHaveClass("z-0");
    // Lower opacity than the hero ambient so terminal text stays readable.
    expect(el).toHaveClass("opacity-[0.14]");
    expect(el).toHaveAttribute("aria-hidden", "true");
  });
});
