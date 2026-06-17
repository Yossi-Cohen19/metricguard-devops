// src/components/landing/__tests__/cardinality-explosion.test.tsx
import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CardinalityExplosion } from "../cardinality-explosion.client";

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
      media: query, onchange: null,
      addEventListener: vi.fn(), removeEventListener: vi.fn(),
      addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(),
    })),
  });
}
beforeEach(() => {
  vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} });
});
afterEach(() => { setSearch(""); setReducedMotion(false); vi.unstubAllGlobals(); });

describe("CardinalityExplosion", () => {
  it("renders the video with cardinality-explosion sources by default", () => {
    setSearch(""); setReducedMotion(false);
    render(<CardinalityExplosion />);
    const video = screen.getByTestId("cardinality-explosion-video");
    expect(video.querySelector('source[type="video/webm"]')?.getAttribute("src")).toBe("/cardinality-explosion/loop.webm");
    expect(video.querySelector('source[type="video/mp4"]')?.getAttribute("src")).toBe("/cardinality-explosion/loop.mp4");
  });
  it("renders null on ?ambient=off", () => {
    setSearch("?ambient=off");
    const { container } = render(<CardinalityExplosion />);
    expect(container).toBeEmptyDOMElement();
  });
  it("renders poster only on ?snapshot=true", () => {
    setSearch("?snapshot=true");
    render(<CardinalityExplosion />);
    expect(screen.getByTestId("cardinality-explosion-poster")).toBeInTheDocument();
    expect(screen.queryByTestId("cardinality-explosion-video")).not.toBeInTheDocument();
  });
  it("renders poster only on prefers-reduced-motion", () => {
    setReducedMotion(true);
    render(<CardinalityExplosion />);
    expect(screen.getByTestId("cardinality-explosion-poster")).toBeInTheDocument();
    expect(screen.queryByTestId("cardinality-explosion-video")).not.toBeInTheDocument();
  });
});
