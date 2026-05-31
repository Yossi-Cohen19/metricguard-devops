import { render, screen } from '@testing-library/react';
import { describe, it, expect, beforeAll } from 'vitest';

// jsdom has no ResizeObserver — recharts (severity-donut) relies on it.
// Stub before any module imports recharts.
beforeAll(() => {
  // Minimal polyfill is enough for the static-shell render.
  globalThis.ResizeObserver = class {
    observe() { /* noop */ }
    unobserve() { /* noop */ }
    disconnect() { /* noop */ }
  };
});

import { SeverityDonut } from '@/components/charts/severity-donut.client';

describe('SeverityDonut', () => {
  const data = { critical: 4, high: 12, medium: 21, low: 10 };

  it('renders center label with total + FINDINGS', () => {
    render(<SeverityDonut data={data} />);
    expect(screen.getByText('47')).toBeInTheDocument();
    expect(screen.getByText(/FINDINGS/i)).toBeInTheDocument();
  });

  it('emits sr-only breakdown for all 4 severities', () => {
    render(<SeverityDonut data={data} />);
    expect(screen.getByText(/Critical: 4/i)).toBeInTheDocument();
    expect(screen.getByText(/High: 12/i)).toBeInTheDocument();
    expect(screen.getByText(/Medium: 21/i)).toBeInTheDocument();
    expect(screen.getByText(/Low: 10/i)).toBeInTheDocument();
  });
});
