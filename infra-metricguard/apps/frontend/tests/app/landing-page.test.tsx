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
  it("renders the mid-page sections in spec order after the landing ROI estimator removal", () => {
    render(<Page />);
    const text = document.body.textContent ?? "";
    const idx = (s: string) => text.indexOf(s);
    expect(idx("Five layers. One verdict.")).toBeGreaterThan(idx("OSS Repos"));
    expect(idx("From install to protected merges.")).toBeGreaterThan(idx("Five layers. One verdict."));
    expect(idx("See it run")).toBeGreaterThan(idx("From install to protected merges."));
    expect(idx("Enterprise-Grade Detection")).toBeGreaterThan(idx("See it run"));
    expect(idx("From source code to metric sink.")).toBeGreaterThan(idx("Enterprise-Grade Detection"));
    expect(idx("Supported Sinks, SDKs & Live APIs")).toBeGreaterThan(idx("From source code to metric sink."));
    expect(idx("Connect live telemetry, only when you opt in.")).toBeGreaterThan(idx("Supported Sinks, SDKs & Live APIs"));
    expect(idx("Compare full pricing")).toBeGreaterThan(idx("Connect live telemetry, only when you opt in."));
  });

  it("does not render the removed landing ROI estimator block", () => {
    render(<Page />);
    expect(screen.queryByRole("heading", { name: /estimate your monthly cardinality risk/i })).toBeNull();
    expect(screen.queryByText(/Adjust spend and service count to model preventable observability waste/i)).toBeNull();
    expect(screen.queryByText(/Estimated MetricGuard ROI/i)).toBeNull();
    expect(screen.queryByRole("link", { name: /how is this calculated/i })).toBeNull();
  });

  it("does NOT render the deleted inline 14-row pricing volume bundles ladder", () => {
    render(<Page />);
    expect(screen.queryByText(/volume bundles/i)).toBeNull();
    expect(screen.queryByText(/start enterprise trial/i)).toBeNull();
  });

  it("restores platform coverage without the removed language scoreboard", () => {
    render(<Page />);
    expect(screen.getByRole("heading", { name: /from source code to metric sink/i, level: 2 })).toBeInTheDocument();
    expect(document.querySelectorAll("[data-platform-pill]")).toHaveLength(40);
    expect(document.querySelectorAll("[data-live-api-badge]")).toHaveLength(9);
    expect(document.querySelector("[data-testid='coverage-chart']")).toBeNull();
    expect(screen.queryByText(/2,063 deterministic rules/i)).toBeNull();
  });

  it("renders <FinalCtaBand /> as the page closer (Gap 1)", () => {
    render(<Page />);
    const text = document.body.textContent ?? "";
    expect(text.indexOf("Run the scan before the bill exists."))
      .toBeGreaterThan(text.indexOf("Compare full pricing"));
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
    // Order: How-It-Works -> Capabilities Grid -> Platform Coverage
    const text = document.body.textContent ?? "";
    expect(text.indexOf("Enterprise-Grade Detection"))
      .toBeGreaterThan(text.indexOf("From install to protected merges."));
    expect(text.indexOf("From source code to metric sink."))
      .toBeGreaterThan(text.indexOf("Enterprise-Grade Detection"));
    expect(text.indexOf("Estimated MetricGuard ROI")).toBe(-1);
  });

  it('renders all landing sections in the canonical row order after the ROI row removal', () => {
    render(<Page />);
    const text = document.body.textContent ?? '';
    const order = [
      'Find the line of code',                  // row 1 — Hero H1
      'OSS Repos',                               // row 2 — ProofStrip premium metrics row label (post-2026-06-09 v3 rewrite; plan's 'precision' collides with JSON-LD <script> textContent so we use this block's label as the row-2 anchor)
      'Five layers. One verdict.',               // row 3 — Source-to-sink pipeline
      'From install to protected merges.',   // row 4 — How It Works
      'See it run',                              // row 5 — HeroTerminal mid-page
      'Enterprise-Grade Detection',              // row 6 — Capabilities Grid
      'From source code to metric sink.',         // row 7 — PlatformCoverageBand
      'Supported Sinks, SDKs & Live APIs',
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
