// src/components/landing/_ambient/__tests__/ambient-video.test.tsx
import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AmbientVideo } from "../ambient-video";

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
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  vi.useRealTimers();
  setSearch("");
  setReducedMotion(false);
  vi.unstubAllGlobals();
});

const PROPS = { testId: "demo-ambient", srcDir: "/demo-ambient", opacityClassName: "opacity-40" } as const;

describe("AmbientVideo", () => {
  it("renders the video with both sources by default", () => {
    setSearch("");
    setReducedMotion(false);
    render(<AmbientVideo {...PROPS} />);
    const video = screen.getByTestId("demo-ambient-video");
    expect(video).toBeInTheDocument();
    expect(video).not.toHaveAttribute("poster");
    expect(video.querySelector('source[type="video/webm"]')?.getAttribute("src")).toBe("/demo-ambient/loop.webm");
    expect(video.querySelector('source[type="video/mp4"]')?.getAttribute("src")).toBe("/demo-ambient/loop.mp4");
  });
  it("renders null on ?ambient=off", () => {
    setSearch("?ambient=off");
    const { container } = render(<AmbientVideo {...PROPS} />);
    expect(container).toBeEmptyDOMElement();
  });
  it("renders poster only on ?snapshot=true", () => {
    setSearch("?snapshot=true");
    render(<AmbientVideo {...PROPS} />);
    expect(screen.getByTestId("demo-ambient-poster")).toBeInTheDocument();
    expect(screen.queryByTestId("demo-ambient-video")).not.toBeInTheDocument();
  });
  it("renders poster only on prefers-reduced-motion", () => {
    setReducedMotion(true);
    render(<AmbientVideo {...PROPS} />);
    expect(screen.getByTestId("demo-ambient-poster")).toBeInTheDocument();
    expect(screen.queryByTestId("demo-ambient-video")).not.toBeInTheDocument();
  });
  it("applies decorative + opacity classes and aria-hidden", () => {
    render(<AmbientVideo {...PROPS} />);
    const container = screen.getByTestId("demo-ambient");
    expect(container).toHaveAttribute("aria-hidden", "true");
    expect(container.className).toBe(
      "pointer-events-none absolute inset-0 z-0 overflow-hidden opacity-40",
    );
  });

  it("plays on intersect and pauses on un-intersect (offscreen-pause)", () => {
    setSearch("");
    setReducedMotion(false);

    // Capture the IO callback so we can drive intersection state manually.
    let ioCallback: (entries: Array<{ isIntersecting: boolean }>) => void = () => {};
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(cb: (entries: Array<{ isIntersecting: boolean }>) => void) {
          ioCallback = cb;
        }
        observe() {}
        disconnect() {}
      },
    );

    const play = vi
      .spyOn(HTMLMediaElement.prototype, "play")
      .mockResolvedValue(undefined as never);
    const pause = vi
      .spyOn(HTMLMediaElement.prototype, "pause")
      .mockImplementation(() => {});

    render(<AmbientVideo {...PROPS} />);

    // Enters the viewport → plays.
    ioCallback([{ isIntersecting: true }]);
    expect(play).toHaveBeenCalled();

    // Leaves the viewport → pauses.
    ioCallback([{ isIntersecting: false }]);
    expect(pause).toHaveBeenCalled();

    play.mockRestore();
    pause.mockRestore();
  });

  it("can defer decorative playback without delaying the poster element", () => {
    vi.useFakeTimers();
    let ioCallback: (entries: Array<{ isIntersecting: boolean }>) => void = () => {};
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(cb: (entries: Array<{ isIntersecting: boolean }>) => void) {
          ioCallback = cb;
        }
        observe() {}
        disconnect() {}
      },
    );
    const play = vi
      .spyOn(HTMLMediaElement.prototype, "play")
      .mockResolvedValue(undefined as never);

    render(
      <AmbientVideo
        {...PROPS}
        videoPosterSrc="/demo-ambient/poster-lcp.webp"
        playDelayMs={4000}
      />,
    );
    expect(screen.getByTestId("demo-ambient-video")).toHaveAttribute(
      "poster",
      "/demo-ambient/poster-lcp.webp",
    );
    ioCallback([{ isIntersecting: true }]);
    expect(play).not.toHaveBeenCalled();

    vi.advanceTimersByTime(4000);
    ioCallback([{ isIntersecting: true }]);
    expect(play).toHaveBeenCalledOnce();

    play.mockRestore();
  });
});
