import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { RoiSnapshot } from "@/components/landing/roi-snapshot.client";
import { ROI_SNAPSHOT_DEFAULTS } from "@/lib/marketing/roi";

const emitSpy = vi.fn();
vi.mock("@/lib/marketing/analytics", async (importOriginal) => {
  const actual: Record<string, unknown> = await importOriginal();
  return {
    ...actual,
    emitMarketingEvent: (...args: unknown[]) => emitSpy(...args),
  };
});

describe("<RoiSnapshot /> (Spec 3 §4.4)", () => {
  beforeEach(() => {
    emitSpy.mockReset();
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("renders three labeled inputs with default values and an SSR'd initial savings number", () => {
    render(<RoiSnapshot defaults={ROI_SNAPSHOT_DEFAULTS} />);
    expect(screen.getAllByRole("slider")).toHaveLength(3);
    expect(screen.getByTestId("roi-savings-output")).toHaveTextContent(/\$[0-9,]+/);
  });

  it("renders three Radix sliders with role=slider and aria-valuenow matching defaults (Gap 4)", () => {
    render(<RoiSnapshot defaults={ROI_SNAPSHOT_DEFAULTS} />);
    const sliders = screen.getAllByRole("slider");
    expect(sliders).toHaveLength(3);
    const ariaValues = sliders.map((s) => Number(s.getAttribute("aria-valuenow")));
    expect(ariaValues).toEqual([
      ROI_SNAPSHOT_DEFAULTS.teamSize,
      ROI_SNAPSHOT_DEFAULTS.currentSpendUSD,
      ROI_SNAPSHOT_DEFAULTS.services,
    ]);
  });

  it("each slider has min/max/step from ROI_SNAPSHOT_LIMITS", () => {
    render(<RoiSnapshot defaults={ROI_SNAPSHOT_DEFAULTS} />);
    const [team] = screen.getAllByRole("slider");
    expect(team.getAttribute("aria-valuemin")).toBe("1");
    expect(team.getAttribute("aria-valuemax")).toBe("500");
  });

  it("displays the current numeric readout next to the label (e.g. \"Team size: 25\")", () => {
    render(<RoiSnapshot defaults={ROI_SNAPSHOT_DEFAULTS} />);
    expect(screen.getByText(/Team size:\s*25/i)).toBeInTheDocument();
    expect(screen.getByText(/services:\s*40/i)).toBeInTheDocument();
  });

  it("debounces input changes by 120ms and emits roi_snapshot_input_change with the input name", () => {
    render(<RoiSnapshot defaults={ROI_SNAPSHOT_DEFAULTS} />);
    const sliders = screen.getAllByRole("slider");
    // sliders are rendered in field order: teamSize, currentSpendUSD, services
    const servicesSlider = sliders[2];
    // Radix slider responds to ArrowRight by stepping +1 on the thumb
    fireEvent.keyDown(servicesSlider, { key: "ArrowRight" });
    expect(emitSpy).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(120);
    });
    expect(emitSpy).toHaveBeenCalledWith(
      "roi_snapshot_input_change",
      expect.objectContaining({ input: "services" })
    );
  });

  it("renders a methodology tooltip link to /docs#roi-methodology", () => {
    render(<RoiSnapshot defaults={ROI_SNAPSHOT_DEFAULTS} />);
    const methodology = screen.getByRole("link", { name: /how is this calculated/i });
    expect(methodology).toHaveAttribute("href", "/docs#roi-methodology");
  });

  it("output node uses tabular-nums for stable count-up width", () => {
    render(<RoiSnapshot defaults={ROI_SNAPSHOT_DEFAULTS} />);
    expect(screen.getByTestId("roi-savings-output")).toHaveClass("tabular-nums");
  });
});
