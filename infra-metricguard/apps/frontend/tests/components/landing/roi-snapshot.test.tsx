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
    expect(screen.getByLabelText(/team size/i)).toHaveValue(ROI_SNAPSHOT_DEFAULTS.teamSize);
    expect(screen.getByLabelText(/monthly observability spend/i)).toHaveValue(ROI_SNAPSHOT_DEFAULTS.currentSpendUSD);
    expect(screen.getByLabelText(/# services/i)).toHaveValue(ROI_SNAPSHOT_DEFAULTS.services);
    expect(screen.getByTestId("roi-savings-output")).toHaveTextContent(/\$[0-9,]+/);
  });

  it("debounces input changes by 120ms and emits roi_snapshot_input_change with the input name", () => {
    render(<RoiSnapshot defaults={ROI_SNAPSHOT_DEFAULTS} />);
    const services = screen.getByLabelText(/# services/i);
    fireEvent.change(services, { target: { value: "100" } });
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
