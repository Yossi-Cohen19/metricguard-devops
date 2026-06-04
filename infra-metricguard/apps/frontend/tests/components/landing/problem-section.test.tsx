import { beforeAll, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { ProblemSection } from '@/components/landing/problem-section';

beforeAll(() => {
  if (typeof globalThis.IntersectionObserver === 'undefined') {
    (globalThis as Record<string, unknown>).IntersectionObserver = class {
      observe() {}
      disconnect() {}
      unobserve() {}
    };
  }
});

describe('<ProblemSection /> (Gap 5 — Spec §4.1 row 3)', () => {
  it('renders the $47k objection-handler heading', () => {
    render(<ProblemSection />);
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(/\$47,000/);
  });
  it('renders the UNBOUNDED Go snippet sourced from xray-samples (sink line)', () => {
    render(<ProblemSection />);
    // NOTE: relaxed from getByText to getAllByText — the BOUNDED fix legitimately
    // keeps the same statsd.Histogram sink (the whole point is "one token swap" on
    // the label arg, not a different sink). Both panels render the sink line.
    expect(screen.getAllByText(/statsd\.Histogram/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/UNBOUNDED/i).length).toBeGreaterThanOrEqual(1);
  });
  it('renders a BOUNDED counterpart with the 1-line tier-bounded fix', () => {
    render(<ProblemSection />);
    expect(screen.getAllByText(/BOUNDED/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/X-User-Type/)).toBeInTheDocument();
  });
  it('shows the dollar delta annotation (≈$47k → ≈$0)', () => {
    render(<ProblemSection />);
    expect(screen.getByText(/≈\s*\$0/)).toBeInTheDocument();
  });
});
