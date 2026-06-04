import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { BenchmarkChart } from '../benchmark-chart.client';

// JSDOM has no ResizeObserver; Recharts needs it. (Also polyfilled in tests/setup.ts
// but redeclare locally so this file is robust if run in isolation.)
class RO { observe() {} unobserve() {} disconnect() {} }
(globalThis as unknown as { ResizeObserver: typeof RO }).ResizeObserver = RO;

describe('<BenchmarkChart>', () => {
  it('renders the 5 spec-§7.4 repo names as axis ticks', () => {
    render(<BenchmarkChart />);
    for (const repo of ['vault', 'cortex', 'weaviate', 'datadog-agent', 'kubernetes']) {
      expect(screen.getAllByText(repo).length).toBeGreaterThan(0);
    }
  });
  it('exposes the chart with an a11y label naming the metric', () => {
    render(<BenchmarkChart />);
    expect(screen.getByRole('img', { name: /scan time vs repo size/i })).toBeInTheDocument();
  });
  it('renders the frozen attribution line verbatim', () => {
    render(<BenchmarkChart />);
    expect(
      screen.getByText(/Benchmarked on MetricGuard v1\.0\.0 \/ Apple M4 \/ 10 cores \/ 2026-06-03/)
    ).toBeInTheDocument();
  });
});
