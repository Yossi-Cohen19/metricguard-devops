import { render, screen } from '@testing-library/react';
import { describe, it, expect, beforeAll } from 'vitest';
import { FindingsTrend } from '@/components/charts/findings-trend.client';

// jsdom has no ResizeObserver — recharts ResponsiveContainer needs it.
beforeAll(() => {
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
    observe() { /* noop */ }
    unobserve() { /* noop */ }
    disconnect() { /* noop */ }
  };
});

describe('FindingsTrend', () => {
  const series = [
    { date: '2026-05-01', open: 60, resolved: 5 },
    { date: '2026-05-15', open: 52, resolved: 14 },
    { date: '2026-05-31', open: 47, resolved: 23 },
  ];
  const annotations = [
    { date: '2026-05-22', label: 'Sprint 12 fix landed → -8 findings' },
  ];

  it('renders chart with role img', () => {
    render(<FindingsTrend data={series} annotations={annotations} />);
    expect(screen.getByRole('img', { name: /findings trend/i })).toBeInTheDocument();
  });

  it('lists annotation labels in sr-only legend', () => {
    render(<FindingsTrend data={series} annotations={annotations} />);
    expect(screen.getByText(/Sprint 12 fix landed/)).toBeInTheDocument();
  });
});
