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
    expect(idx("Connect live telemetry, only when you opt in.")).toBeGreaterThan(idx("Estimated MetricGuard ROI"));
    expect(idx("Compare full pricing")).toBeGreaterThan(idx("Connect live telemetry, only when you opt in."));
    // Detection Coverage was demoted to row 10 (post-pricing); it is now
    // promoted to row 3 directly after the hero X-Ray card so the platform
    // breadth shows immediately after the live rule demo. The mid-page chain
    // (ROI → LCFL → Pricing) is unchanged.
    expect(idx("From source code to metric sink")).toBeLessThan(idx("Estimated MetricGuard ROI"));
  });

  it("does NOT render the deleted inline 14-row pricing volume bundles ladder", () => {
    render(<Page />);
    expect(screen.queryByText(/volume bundles/i)).toBeNull();
    expect(screen.queryByText(/start enterprise trial/i)).toBeNull();
  });

  it("renders the demoted 36-pill platform coverage section", () => {
    render(<Page />);
    expect(screen.getByRole("heading", { name: /from source code to metric sink/i, level: 2 })).toBeInTheDocument();
  });

  it("renders <FinalCtaBand /> immediately after the Detection Coverage band as the page closer (Gap 1)", () => {
    render(<Page />);
    const text = document.body.textContent ?? "";
    expect(text.indexOf("Run the scan before the bill exists."))
      .toBeGreaterThan(text.indexOf("From source code to metric sink"));
    // 2026-06-09 — "Talk to Sales" CTA copy retired; FinalCtaBand now uses
    // "Email sales" as the secondary CTA per the email-only contact model.
    expect(screen.getAllByRole("link", { name: /email sales/i }).length)
      .toBeGreaterThanOrEqual(1);
  });

  it("renders How It Works three-step section with pip install / scan / CI commands (Gap 6)", () => {
    render(<Page />);
    // Section heading anchors the three-step block; uniquely identifies it
    // vs the hero terminal which also contains 'pip install metricguard'.
    // Retitled 2026-06-09: "Three Steps to Zero Cardinality Debt" →
    // "From install to protected merges."
    expect(
      screen.getByRole("heading", { name: /from install to protected merges/i, level: 2 })
    ).toBeInTheDocument();
    // STEPS array commands — getAllByText because both the hero terminal
    // preview AND the See-it-run terminal header re-use 'pip install
    // metricguard' / 'metricguard scan .'; we assert the section adds at
    // least one copy.
    expect(screen.getAllByText("pip install metricguard").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("metricguard scan .").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/Add to CI/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/SARIF for Code Scanning; JUnit XML for Jenkins and GitLab CI/i))
      .toBeInTheDocument();
    // Order: hero (ProofStrip 'OSS Repos' block) -> Three-Steps heading.
    const text = document.body.textContent ?? "";
    expect(text.indexOf("From install to protected merges."))
      .toBeGreaterThan(text.indexOf("OSS Repos"));
  });

  it("renders Capabilities Grid with all 6 feature tiles (Gap 7)", () => {
    render(<Page />);
    for (const title of [
      "22-Language Coverage",
      "Deterministic Taint Tracing",
      "Financial Impact Engine",
      "Policy-as-Code",
      "CODEOWNERS Routing",
      "CI/CD Native",
    ]) {
      expect(
        screen.getByRole("heading", { name: title, level: 3 })
      ).toBeInTheDocument();
    }
    // Order: How-It-Works -> Capabilities Grid -> ROI Snapshot
    const text = document.body.textContent ?? "";
    expect(text.indexOf("Enterprise-Grade Detection"))
      .toBeGreaterThan(text.indexOf("From install to protected merges."));
    expect(text.indexOf("Estimated MetricGuard ROI"))
      .toBeGreaterThan(text.indexOf("Enterprise-Grade Detection"));
  });

  it('renders all Spec §4.1 sections in the canonical row order 1→11 (overall guard)', () => {
    render(<Page />);
    const text = document.body.textContent ?? '';
    const order = [
      'Find the line of code',                  // row 1 — Hero H1
      'OSS Repos',                               // row 2 — ProofStrip premium metrics row label (post-2026-06-09 v3 rewrite; plan's 'precision' collides with JSON-LD <script> textContent so we use this block's label as the row-2 anchor)
      'From source code to metric sink',         // row 3 — PlatformCoverageBand (Detection Coverage band, renamed 2026-06-09; sits directly below the hero X-Ray card)
      'From install to protected merges.',   // row 4 — How It Works
      'See it run',                              // row 5 — HeroTerminal mid-page
      'Enterprise-Grade Detection',              // row 6 — Capabilities Grid
      'Estimated MetricGuard ROI',               // row 7 — ROI Snapshot
      'Connect live telemetry, only when you opt in.',           // row 8 — LCFL teaser
      'Compare full pricing',                    // row 9 — PricingPreview
      'Run the scan before the bill exists.',       // row 10 — FinalCtaBand
    ];
    let last = -1;
    for (const phrase of order) {
      const idx = text.indexOf(phrase);
      expect(idx, `"${phrase}" must appear after the previous section`).toBeGreaterThan(last);
      last = idx;
    }
  });
});
