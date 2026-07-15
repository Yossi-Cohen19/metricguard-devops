import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { HeroAmbient } from "../hero-ambient.client";

// Mirrors the M1B test pattern (use-xray-snapshot-mode.test.ts): drive the
// three gates via window.location.search + a window.matchMedia mock, then
// assert which branch (null / poster-only / video) renders.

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

describe("HeroAmbient", () => {
  beforeEach(() => {
    setSearch("");
    setReducedMotion(false);
  });
  afterEach(() => {
    setSearch("");
  });

  it("renders the <video> element by default (no flags, no reduced-motion)", () => {
    render(<HeroAmbient />);
    expect(screen.getByTestId("hero-ambient")).toBeInTheDocument();
    expect(screen.getByTestId("hero-ambient-video")).toHaveAttribute(
      "poster",
      "/hero-ambient/poster-lcp.webp",
    );
    expect(screen.queryByTestId("hero-ambient-poster")).not.toBeInTheDocument();
  });

  it("renders nothing when ?ambient=off", () => {
    setSearch("?ambient=off");
    render(<HeroAmbient />);
    expect(screen.queryByTestId("hero-ambient")).not.toBeInTheDocument();
    expect(screen.queryByTestId("hero-ambient-video")).not.toBeInTheDocument();
    expect(screen.queryByTestId("hero-ambient-poster")).not.toBeInTheDocument();
  });

  it("renders POSTER only when ?snapshot=true (no <video>)", () => {
    setSearch("?snapshot=true");
    render(<HeroAmbient />);
    expect(screen.getByTestId("hero-ambient-poster")).toBeInTheDocument();
    expect(screen.queryByTestId("hero-ambient-video")).not.toBeInTheDocument();
  });

  it("renders POSTER only under prefers-reduced-motion: reduce (no <video>)", () => {
    setReducedMotion(true);
    render(<HeroAmbient />);
    expect(screen.getByTestId("hero-ambient-poster")).toBeInTheDocument();
    expect(screen.queryByTestId("hero-ambient-video")).not.toBeInTheDocument();
  });

  it("is decorative — pointer-events disabled, behind content (z-0), aria-hidden", () => {
    render(<HeroAmbient />);
    const el = screen.getByTestId("hero-ambient");
    expect(el).toHaveClass("pointer-events-none");
    expect(el).toHaveClass("z-0");
    expect(el).toHaveAttribute("aria-hidden", "true");
  });

  it("ambient=off wins even with snapshot present (renders null)", () => {
    setSearch("?ambient=off&snapshot=true");
    render(<HeroAmbient />);
    expect(screen.queryByTestId("hero-ambient")).not.toBeInTheDocument();
  });
});
