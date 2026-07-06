import { render, screen } from "@testing-library/react";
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

  it("renders the pagination chip with N/M and manual arrows only", () => {
    render(<HeroRotate>{items(4)}</HeroRotate>);
    expect(screen.getByLabelText(/worst finding/i)).toBeInTheDocument();
    expect(screen.getByText("1/4")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /previous finding/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /next finding/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /pause|resume/i })).not.toBeInTheDocument();
  });

  it("hides pager controls when there is only one finding", () => {
    render(<HeroRotate>{items(1)}</HeroRotate>);
    expect(screen.queryByLabelText(/worst finding/i)).not.toBeInTheDocument();
    expect(screen.queryByText("1/1")).not.toBeInTheDocument();
    expect(screen.getByText("slide 0")).toBeInTheDocument();
  });

  it("advances to slide 2 when user clicks the › arrow", async () => {
    const user = userEvent.setup();
    render(<HeroRotate>{items(3)}</HeroRotate>);
    await user.click(screen.getByRole("button", { name: /next finding/i }));
    expect(screen.getByText("2/3")).toBeInTheDocument();
  });

  it("does not render an autoplay progress timer", () => {
    render(<HeroRotate>{items(3)}</HeroRotate>);
    expect(screen.getByText("1/3")).toBeInTheDocument();
    expect(document.querySelector('[class*="progressFill"]')).toBeNull();
    expect(document.querySelector('[class*="progressTrack"]')).toBeNull();
  });

  it("keeps the position indicator visible under prefers-reduced-motion: reduce", () => {
    (window.matchMedia as ReturnType<typeof vi.fn>).mockImplementation((q: string) => ({
      matches: q.includes("reduce"), media: q, onchange: null,
      addEventListener: vi.fn(), removeEventListener: vi.fn(),
      addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(),
    }));
    render(<HeroRotate>{items(3)}</HeroRotate>);
    expect(screen.getByText("1/3")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /next finding/i })).toBeInTheDocument();
  });

  it("clicking the ‹ arrow wraps to the final finding without localStorage state", async () => {
    const user = userEvent.setup();
    render(<HeroRotate>{items(3)}</HeroRotate>);
    await user.click(screen.getByRole("button", { name: /previous finding/i }));
    // Wrap-around: index 0 - 1 = 2 (modulo 3), counter reads 3/3.
    expect(screen.getByText("3/3")).toBeInTheDocument();
    expect(localStorage.getItem("mg-hero-rotate-paused")).toBeNull();
  });
});
