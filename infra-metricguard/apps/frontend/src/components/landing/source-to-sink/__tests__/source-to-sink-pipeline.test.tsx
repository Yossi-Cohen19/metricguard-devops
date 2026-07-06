import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { SourceToSinkPipeline } from "../source-to-sink-pipeline.client";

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

beforeAll(() => {
  // Radix Popover (the (?) click-to-explain) needs these in jsdom for click /
  // pointer interactions; jsdom doesn't implement them.
  const proto = Element.prototype as unknown as Record<string, unknown>;
  proto.hasPointerCapture ??= () => false;
  proto.setPointerCapture ??= () => {};
  proto.releasePointerCapture ??= () => {};
  proto.scrollIntoView ??= () => {};
});

beforeEach(() => {
  // Stub IO so it never fires → default mode stays at step 0 (offscreen).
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

describe("SourceToSinkPipeline", () => {
  it("renders the source token and all 5 layer labels", () => {
    setReducedMotion(false);
    render(<SourceToSinkPipeline />);
    expect(screen.getByTestId("s2s-token")).toHaveTextContent("userID");
    expect(screen.getByTestId("s2s-label-1")).toHaveTextContent("Semgrep");
    expect(screen.getByTestId("s2s-label-2")).toHaveTextContent("DFA");
    expect(screen.getByTestId("s2s-label-3")).toHaveTextContent("SSA");
    expect(screen.getByTestId("s2s-label-4")).toHaveTextContent("Signal classifier");
    expect(screen.getByTestId("s2s-label-5")).toHaveTextContent("LCFL");
  });

  it("does not light gates or show the verdict before the animation runs", () => {
    setReducedMotion(false); // IO stub never fires → step 0
    render(<SourceToSinkPipeline />);
    expect(screen.getByTestId("s2s-gate-1")).toHaveAttribute("data-lit", "false");
    expect(screen.queryByTestId("s2s-verdict")).not.toBeInTheDocument();
  });

  it("renders the final state immediately under prefers-reduced-motion", () => {
    setReducedMotion(true);
    render(<SourceToSinkPipeline />);
    for (let n = 1; n <= 5; n++) {
      expect(screen.getByTestId(`s2s-gate-${n}`)).toHaveAttribute("data-lit", "true");
    }
    expect(screen.getByTestId("s2s-verdict-level")).toHaveTextContent("TRUE_DANGER");
    expect(screen.getByTestId("s2s-verdict-level")).toHaveTextContent("$5,000");
    expect(screen.getByTestId("s2s-illustrative")).toHaveTextContent(/illustrative/i);
    // No replay control in poster/reduced-motion mode.
    expect(screen.queryByTestId("s2s-replay")).not.toBeInTheDocument();
  });

  it("draws the sink but never marks it exploded", () => {
    setReducedMotion(true);
    render(<SourceToSinkPipeline />);
    const sink = screen.getByTestId("s2s-sink");
    expect(sink).toHaveAttribute("data-exploded", "false");
    expect(sink).toHaveAttribute("data-quarantined", "true");
  });

  it("uses a column→row responsive layout for the pipeline track", () => {
    render(<SourceToSinkPipeline />);
    const row = screen.getByTestId("s2s-row");
    expect(row.className).toContain("flex-col");
    expect(row.className).toContain("md:flex-row");
  });

  it("hides unlit gate annotations from assistive tech, reveals lit ones", () => {
    setReducedMotion(false); // step 0 → annotation 1 not lit
    const { unmount } = render(<SourceToSinkPipeline />);
    expect(screen.getByTestId("s2s-annotation-1")).toHaveAttribute("aria-hidden", "true");
    unmount();
    setReducedMotion(true); // final state → all lit
    render(<SourceToSinkPipeline />);
    expect(screen.getByTestId("s2s-annotation-1")).toHaveAttribute("aria-hidden", "false");
  });

  it("frames the walkthrough as a single label's journey", () => {
    render(<SourceToSinkPipeline />);
    expect(screen.getByTestId("s2s-demo-tag")).toHaveTextContent(/one label's journey/i);
  });

  it("exposes a (?) explain control for all 5 layers, regardless of lit state", () => {
    setReducedMotion(false); // step 0 — gates unlit, controls still present
    render(<SourceToSinkPipeline />);
    const names = ["Semgrep", "DFA", "SSA", "Signal classifier", "LCFL"];
    names.forEach((name, i) => {
      expect(screen.getByTestId(`s2s-explain-${i + 1}`)).toHaveAccessibleName(`How ${name} works`);
    });
  });

  it("opens a click-to-explain popover naming the SSA analyzers", async () => {
    render(<SourceToSinkPipeline />);
    fireEvent.click(screen.getByTestId("s2s-explain-3"));
    const body = await screen.findByTestId("s2s-explainer-3");
    expect(body).toHaveTextContent(/Roslyn/);
    expect(body).toHaveTextContent(/Go SSA-IR/);
  });

  it("shows the classifier's three outcomes, colour-coded, under the verdict layer", () => {
    setReducedMotion(true); // final state → verdict layer lit
    render(<SourceToSinkPipeline />);
    expect(screen.getByTestId("s2s-verdict-danger")).toHaveTextContent("TRUE_DANGER");
    expect(screen.getByTestId("s2s-verdict-review")).toHaveTextContent("NEEDS_REVIEW");
    expect(screen.getByTestId("s2s-verdict-noise")).toHaveTextContent("NOISE");
    expect(screen.getByTestId("s2s-verdict-review").className).toMatch(/amber/);
    expect(screen.getByTestId("s2s-verdict-noise").className).toMatch(/emerald/);
  });
});
