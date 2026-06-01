import { render, screen, fireEvent, act } from "@testing-library/react";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { TroubleshootAccordion } from "@/components/docs/troubleshoot-accordion.client";

const ITEMS = [
  { id: "ts-1", title: "tree-sitter wheel fails on ARM64", layer: "install" as const, body: "Use python:3.12-slim-bookworm." },
  { id: "ts-2", title: "Go SSA times out", layer: "ssa" as const, body: "Increase --ssa-timeout." },
  { id: "ts-3", title: "License JWT expired", layer: "license" as const, body: "Refresh the token; cache re-validates." },
];

describe("TroubleshootAccordion", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("renders every item collapsed by default", () => {
    const { container } = render(<TroubleshootAccordion items={ITEMS} />);
    // <summary> exposes role=button in ARIA; fall back to tagName query when
    // jsdom does not honour that mapping (spec §7.7 fallback note).
    const summaries = container.querySelectorAll("summary");
    expect(summaries).toHaveLength(3);
    summaries.forEach((s) => {
      expect(s.closest("details")?.hasAttribute("open")).toBe(false);
    });
  });
  it("clicking a header expands its panel", () => {
    const { container } = render(<TroubleshootAccordion items={ITEMS} />);
    const summary = Array.from(container.querySelectorAll("summary")).find((s) =>
      s.textContent?.includes("Go SSA times out")
    )!;
    fireEvent.click(summary);
    expect(screen.getByText("Increase --ssa-timeout.")).toBeVisible();
  });
  it("typing in the search input filters items after 120ms debounce", () => {
    render(<TroubleshootAccordion items={ITEMS} />);
    fireEvent.change(screen.getByPlaceholderText(/Search troubleshooting/i), { target: { value: "jwt" } });
    act(() => { vi.advanceTimersByTime(120); });
    expect(screen.queryByText(/tree-sitter wheel/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Go SSA times out/)).not.toBeInTheDocument();
    expect(screen.getByText(/License JWT expired/)).toBeInTheDocument();
  });
  it("each item displays its layer tag (install / ssa / license / output)", () => {
    render(<TroubleshootAccordion items={ITEMS} />);
    expect(screen.getByText("install")).toBeInTheDocument();
    expect(screen.getByText("ssa")).toBeInTheDocument();
    expect(screen.getByText("license")).toBeInTheDocument();
  });
});
