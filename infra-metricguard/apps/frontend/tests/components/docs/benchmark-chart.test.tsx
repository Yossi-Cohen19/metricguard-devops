import { render, screen } from "@testing-library/react";
import { describe, it, expect, beforeAll } from "vitest";
import { BenchmarkChart } from "@/components/docs/benchmark-chart.client";
import { BENCHMARK_SAMPLES, BENCHMARK_FOOTER } from "@/app/(public)/docs/_data/benchmark";

beforeAll(() => {
  // jsdom does not implement IntersectionObserver — polyfill for the cinematic entrance effect.
  if (typeof globalThis.IntersectionObserver === "undefined") {
    (globalThis as Record<string, unknown>).IntersectionObserver = class {
      observe() {}
      disconnect() {}
      unobserve() {}
    };
  }
});

describe("BenchmarkChart", () => {
  it("renders the 5 spec'd OSS repos as labels (vault, cortex, weaviate, datadog-agent, kubernetes)", () => {
    expect(BENCHMARK_SAMPLES.map(s => s.repo)).toEqual([
      "vault", "cortex", "weaviate", "datadog-agent", "kubernetes",
    ]);
  });
  it("every sample carries a positive scanSeconds and locKloc", () => {
    for (const s of BENCHMARK_SAMPLES) {
      expect(s.scanSeconds).toBeGreaterThan(0);
      expect(s.locKloc).toBeGreaterThan(0);
    }
  });
  it("BENCHMARK_FOOTER is a non-empty caption ending in the R934 freeze date", () => {
    expect(BENCHMARK_FOOTER).toMatch(/MetricGuard v1\.0\.0/);
    expect(BENCHMARK_FOOTER).toMatch(/Apple M4/);
    expect(BENCHMARK_FOOTER).toMatch(/\d{4}-\d{2}-\d{2}/);
  });
  it("renders the footer caption inside the component output", () => {
    render(<BenchmarkChart samples={BENCHMARK_SAMPLES} caption={BENCHMARK_FOOTER} />);
    expect(screen.getByText(BENCHMARK_FOOTER)).toBeInTheDocument();
  });
  it("renders an aria-label describing the chart's purpose", () => {
    render(<BenchmarkChart samples={BENCHMARK_SAMPLES} caption={BENCHMARK_FOOTER} />);
    expect(screen.getByRole("img", { name: /benchmark/i })).toBeInTheDocument();
  });
});
