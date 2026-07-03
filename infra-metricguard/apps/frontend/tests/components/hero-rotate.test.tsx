import { render, screen, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { HeroRotate } from "@/components/hero/hero-rotate.client";

function items(n: number) {
  return Array.from({ length: n }, (_, i) => (
    <div key={i} data-testid={`slide-${i}`}>slide {i}</div>
  ));
}

function installLocalStoragePolyfill() {
  const store = new Map<string, string>();
  const ls = {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => { store.set(k, String(v)); },
    removeItem: (k: string) => { store.delete(k); },
    clear: () => { store.clear(); },
    key: (i: number) => Array.from(store.keys())[i] ?? null,
    get length() { return store.size; },
  };
  Object.defineProperty(window, "localStorage", { value: ls, writable: true, configurable: true });
  Object.defineProperty(globalThis, "localStorage", { value: ls, writable: true, configurable: true });
}

describe("HeroRotate", () => {
  beforeEach(() => {
    installLocalStoragePolyfill();
    localStorage.clear();
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: vi.fn().mockImplementation((q: string) => ({
        matches: false, media: q, onchange: null,
        addEventListener: vi.fn(), removeEventListener: vi.fn(),
        addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(),
      })),
    });
  });

  it("renders the pagination chip with N/M and pause button", () => {
    render(<HeroRotate intervalMs={10_000}>{items(4)}</HeroRotate>);
    expect(screen.getByLabelText(/worst finding/i)).toBeInTheDocument();
    expect(screen.getByText("1/4")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /pause/i })).toBeInTheDocument();
  });

  it("hides pager and pause controls when there is only one finding", () => {
    render(<HeroRotate intervalMs={10_000}>{items(1)}</HeroRotate>);
    expect(screen.queryByLabelText(/worst finding/i)).not.toBeInTheDocument();
    expect(screen.queryByText("1/1")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /pause/i })).not.toBeInTheDocument();
    expect(screen.getByText("slide 0")).toBeInTheDocument();
  });

  it("advances to slide 2 when user clicks the › arrow", async () => {
    const user = userEvent.setup();
    render(<HeroRotate intervalMs={10_000}>{items(3)}</HeroRotate>);
    await user.click(screen.getByRole("button", { name: /next finding/i }));
    expect(screen.getByText("2/3")).toBeInTheDocument();
  });

  it("auto-advances a 3-finding carousel when the progress animation completes", () => {
    render(<HeroRotate intervalMs={10_000}>{items(3)}</HeroRotate>);
    expect(screen.getByText("1/3")).toBeInTheDocument();
    const progress = document.querySelector('[class*="progressFill"]');
    expect(progress).not.toBeNull();
    act(() => {
      progress!.dispatchEvent(new Event("animationend", { bubbles: true }));
    });
    expect(screen.getByText("2/3")).toBeInTheDocument();
  });

  it("persists pause state to localStorage when user clicks pause", async () => {
    const user = userEvent.setup();
    render(<HeroRotate intervalMs={10_000}>{items(3)}</HeroRotate>);
    await user.click(screen.getByRole("button", { name: /pause/i }));
    expect(localStorage.getItem("mg-hero-rotate-paused")).toBe("1");
    expect(screen.getByRole("button", { name: /resume/i })).toBeInTheDocument();
  });

  it("does not auto-advance while paused", async () => {
    const user = userEvent.setup();
    render(<HeroRotate intervalMs={10_000}>{items(3)}</HeroRotate>);
    await user.click(screen.getByRole("button", { name: /pause/i }));
    expect(screen.queryByText("1/3")).toBeInTheDocument();
    expect(document.querySelector('[class*="progressFill"]')).not.toBeNull();
    act(() => {
      document.querySelector('[class*="progressFill"]')!.dispatchEvent(new Event("animationend", { bubbles: true }));
    });
    expect(screen.getByText("1/3")).toBeInTheDocument();
  });

  it("hides the pagination chip when prefers-reduced-motion: reduce", () => {
    (window.matchMedia as ReturnType<typeof vi.fn>).mockImplementation((q: string) => ({
      matches: q.includes("reduce"), media: q, onchange: null,
      addEventListener: vi.fn(), removeEventListener: vi.fn(),
      addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(),
    }));
    render(<HeroRotate intervalMs={10_000}>{items(3)}</HeroRotate>);
    expect(screen.queryByText("1/3")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /next finding/i })).toBeInTheDocument();
  });

  // Plan 4 Phase 3 Inc 13 Task 13.3 — re-mount with the persisted "paused=1"
  // flag must start the component in the paused state. Without this, the
  // Pause button would not survive a route segment change.
  it("starts paused on re-mount when localStorage has paused=1 persisted", async () => {
    localStorage.setItem("mg-hero-rotate-paused", "1");
    await act(async () => {
      render(<HeroRotate intervalMs={10_000}>{items(3)}</HeroRotate>);
    });
    // Toggle action surfaces as "Resume" when current state is paused.
    expect(screen.getByRole("button", { name: /resume/i })).toBeInTheDocument();
  });

  // Inc 13 Task 13.3 — paginating via the prev chevron also pauses + persists,
  // mirroring the next-chevron contract. The two arrows must symmetric.
  it("clicking the ‹ arrow also pauses and persists state", async () => {
    const user = userEvent.setup();
    render(<HeroRotate intervalMs={10_000}>{items(3)}</HeroRotate>);
    await user.click(screen.getByRole("button", { name: /previous finding/i }));
    // Wrap-around: index 0 - 1 = 2 (modulo 3), counter reads 3/3.
    expect(screen.getByText("3/3")).toBeInTheDocument();
    expect(localStorage.getItem("mg-hero-rotate-paused")).toBe("1");
  });
});
