import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SourceToSinkAmbient } from "../source-to-sink-ambient.client";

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

beforeEach(() => {
  vi.stubGlobal("IntersectionObserver", class {
    observe() {}
    disconnect() {}
  });
});
afterEach(() => {
  setSearch("");
  setReducedMotion(false);
  vi.unstubAllGlobals();
});

describe("SourceToSinkAmbient", () => {
  it("renders the video with source-to-sink-ambient sources by default", () => {
    setSearch("");
    setReducedMotion(false);
    render(<SourceToSinkAmbient />);
    const video = screen.getByTestId("source-to-sink-video");
    expect(video.querySelector('source[type="video/webm"]')?.getAttribute("src")).toBe(
      "/source-to-sink-ambient/loop.webm",
    );
    expect(video.querySelector('source[type="video/mp4"]')?.getAttribute("src")).toBe(
      "/source-to-sink-ambient/loop.mp4",
    );
  });

  it("renders null on ?ambient=off", () => {
    setSearch("?ambient=off");
    const { container } = render(<SourceToSinkAmbient />);
    expect(container).toBeEmptyDOMElement();
  });

  it("renders poster only on ?snapshot=true", () => {
    setSearch("?snapshot=true");
    render(<SourceToSinkAmbient />);
    expect(screen.getByTestId("source-to-sink-poster")).toBeInTheDocument();
    expect(screen.queryByTestId("source-to-sink-video")).not.toBeInTheDocument();
  });

  it("uses opacity-20 so the foreground pipeline reads and the gradient shows through", () => {
    render(<SourceToSinkAmbient />);
    expect(screen.getByTestId("source-to-sink").className).toContain("opacity-20");
  });
});
