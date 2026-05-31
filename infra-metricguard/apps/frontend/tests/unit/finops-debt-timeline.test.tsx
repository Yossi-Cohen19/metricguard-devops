import { render, screen } from '@testing-library/react';
import { describe, it, expect, beforeAll } from 'vitest';
import { FinopsDebtTimeline } from '@/components/charts/finops-debt-timeline.client';

// jsdom has no ResizeObserver — recharts ResponsiveContainer relies on it.
// Same minimal polyfill pattern used in tests/app/overview-page.test.tsx.
beforeAll(() => {
  (globalThis as { ResizeObserver: unknown }).ResizeObserver = class {
    observe() { /* noop */ }
    unobserve() { /* noop */ }
    disconnect() { /* noop */ }
  };
});

describe('FinopsDebtTimeline', () => {
  const fixture = [
    { date: '2026-05-01', active: 32000, resolved: 1000 },
    { date: '2026-05-15', active: 41000, resolved: 4500 },
    { date: '2026-05-31', active: 47283, resolved: 12500 },
  ];

  it('renders an svg chart with role="img" and aria-label', () => {
    render(<FinopsDebtTimeline data={fixture} />);
    const chart = screen.getByRole('img', { name: /finops debt timeline/i });
    expect(chart).toBeInTheDocument();
  });

  it('exposes an sr-only data table mirroring the points', () => {
    render(<FinopsDebtTimeline data={fixture} />);
    const rows = screen.getAllByRole('row');
    expect(rows).toHaveLength(4);
    expect(screen.getByText('$47,283')).toBeInTheDocument();
  });
});
