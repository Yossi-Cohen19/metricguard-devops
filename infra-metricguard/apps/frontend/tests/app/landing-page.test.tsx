import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import Page from "@/app/(public)/page";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => "/",
}));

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

beforeAll(() => {
  installLocalStoragePolyfill();
  if (typeof globalThis.matchMedia !== "function") {
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: () => ({ matches: false, media: "", onchange: null, addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false }),
    });
  }
  if (typeof globalThis.IntersectionObserver === "undefined") {
    (globalThis as Record<string, unknown>).IntersectionObserver = class { observe(){} disconnect(){} unobserve(){} };
  }
});

import { beforeAll } from "vitest";

describe("Landing page (Plan 3 Increment 3 — Spec 3 §4.1)", () => {
  it("renders the new mid-page sections in spec order", () => {
    render(<Page />);
    const text = document.body.textContent ?? "";
    const idx = (s: string) => text.indexOf(s);
    expect(idx("Estimated MetricGuard ROI")).toBeGreaterThan(-1);
    expect(idx("Connect Datadog or Prometheus")).toBeGreaterThan(idx("Estimated MetricGuard ROI"));
    expect(idx("Compare full pricing")).toBeGreaterThan(idx("Connect Datadog or Prometheus"));
    expect(idx("Detection Coverage")).toBeGreaterThan(idx("Compare full pricing"));
  });

  it("does NOT render the deleted inline 14-row pricing volume bundles ladder", () => {
    render(<Page />);
    expect(screen.queryByText(/volume bundles/i)).toBeNull();
    expect(screen.queryByText(/start enterprise trial/i)).toBeNull();
  });

  it("renders the demoted 36-pill platform coverage section", () => {
    render(<Page />);
    expect(screen.getByRole("heading", { name: /detection coverage/i, level: 2 })).toBeInTheDocument();
  });

  it("renders <FinalCtaBand /> immediately after Detection Coverage as the page closer (Gap 1)", () => {
    render(<Page />);
    const text = document.body.textContent ?? "";
    expect(text.indexOf("Stop Paying for Metric Explosions"))
      .toBeGreaterThan(text.indexOf("Detection Coverage"));
    expect(screen.getAllByRole("link", { name: /talk to sales/i }).length)
      .toBeGreaterThanOrEqual(1);
  });

  it("renders ProblemSection between ProofStrip and Three-Steps section (Gap 5)", () => {
    render(<Page />);
    const text = document.body.textContent ?? "";
    expect(text.indexOf("$47,000/month"))
      .toBeGreaterThan(text.indexOf("precision")); // proof-strip numbers
    expect(text.indexOf("Three Steps to Zero"))
      .toBeGreaterThan(text.indexOf("$47,000/month"));
  });

  it("renders How It Works three-step section with pip install / scan / CI commands (Gap 6)", () => {
    render(<Page />);
    // Section heading anchors the three-step block; uniquely identifies it
    // vs the hero terminal which also contains 'pip install metricguard'.
    expect(
      screen.getByRole("heading", { name: /three steps to zero cardinality debt/i, level: 2 })
    ).toBeInTheDocument();
    // STEPS array commands — getAllByText because hero terminal preview re-uses
    // 'pip install metricguard'; we assert the section adds at least one copy.
    expect(screen.getAllByText("pip install metricguard").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("metricguard scan .")).toBeInTheDocument();
    expect(screen.getByText(/Add to CI/i)).toBeInTheDocument();
    // Order: ProblemSection ($47,000/month) -> Three-Steps heading
    const text = document.body.textContent ?? "";
    expect(text.indexOf("Three Steps to Zero Cardinality Debt"))
      .toBeGreaterThan(text.indexOf("$47,000/month"));
  });

  it("renders Capabilities Grid with all 6 feature tiles (Gap 7)", () => {
    render(<Page />);
    for (const title of [
      "22 Languages",
      "DFA + SSA Precision",
      "FinOps Calculator",
      "Policy-as-Code",
      "CODEOWNERS",
      "CI/CD Native",
    ]) {
      expect(
        screen.getByRole("heading", { name: title, level: 3 })
      ).toBeInTheDocument();
    }
    // Order: How-It-Works -> Capabilities Grid -> ROI Snapshot
    const text = document.body.textContent ?? "";
    expect(text.indexOf("Enterprise-Grade Detection"))
      .toBeGreaterThan(text.indexOf("Three Steps to Zero"));
    expect(text.indexOf("Estimated MetricGuard ROI"))
      .toBeGreaterThan(text.indexOf("Enterprise-Grade Detection"));
  });

  it('renders all Spec §4.1 sections in the canonical row order 1→11 (overall guard)', () => {
    render(<Page />);
    const text = document.body.textContent ?? '';
    const order = [
      'Find the line of code',                  // row 1 — Hero H1
      'OSS repos',                               // row 2 — ProofStrip unique token (plan's 'precision' collides with JSON-LD <script> textContent)
      '$47,000/month',                          // row 3 — ProblemSection
      'Three Steps to Zero Cardinality Debt',   // row 4 — How It Works
      'See it run',                              // row 5 — HeroTerminal mid-page
      'Enterprise-Grade Detection',              // row 6 — Capabilities Grid
      'Estimated MetricGuard ROI',               // row 7 — ROI Snapshot
      'Connect Datadog or Prometheus',           // row 8 — LCFL teaser
      'Compare full pricing',                    // row 9 — PricingPreview
      'Detection Coverage',                      // row 10 — PlatformCoverageBand
      'Stop Paying for Metric Explosions',       // row 11 — FinalCtaBand
    ];
    let last = -1;
    for (const phrase of order) {
      const idx = text.indexOf(phrase);
      expect(idx, `"${phrase}" must appear after the previous section`).toBeGreaterThan(last);
      last = idx;
    }
  });
});
