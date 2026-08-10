import { render, screen, within } from '@testing-library/react';
import { beforeAll, describe, expect, it } from 'vitest';
import { CostImpactChart } from '@/components/dashboard/cost-impact-chart';
import type { TimelinePoint } from '@/lib/api';

beforeAll(() => {
  (globalThis as { ResizeObserver: unknown }).ResizeObserver = class {
    observe() { /* noop */ }
    unobserve() { /* noop */ }
    disconnect() { /* noop */ }
  };
});

function point(overrides: Partial<TimelinePoint> = {}): TimelinePoint {
  return {
    date: '2026-08-01',
    total_cost: 1200,
    open_findings: 2,
    open_cost_withheld_count: 0,
    open_cost_unknown_count: 0,
    resolved_findings: 7,
    suppressed_count: 3,
    ...overrides,
  };
}

describe('CostImpactChart monetary coverage', () => {
  it('preserves complete stated dollars without a fake resolved-dollar series', () => {
    render(<CostImpactChart data={[point()]} />);
    const table = screen.getByRole('table', { name: /known open monthly cost by scan date/i });
    const chart = screen.getByRole('img', { name: /known open monthly cost grouped by scan date/i });
    expect(within(table).getByText('$1,200')).toBeInTheDocument();
    expect(chart).not.toContainElement(table);
    expect(within(table).queryByRole('columnheader', { name: /resolved/i })).not.toBeInTheDocument();
    expect(screen.queryByTestId('cost-impact-partial-disclosure')).not.toBeInTheDocument();
  });

  it('keeps complete stated zero and a proven empty bucket as exact $0', () => {
    render(<CostImpactChart data={[
      point({ date: '2026-08-01', total_cost: 0, open_findings: 1 }),
      point({
        date: '2026-08-08',
        total_cost: 0,
        open_findings: 0,
        open_cost_withheld_count: 0,
        open_cost_unknown_count: 0,
      }),
    ]} />);
    expect(screen.getAllByText('$0')).toHaveLength(2);
    expect(screen.queryByTestId('cost-impact-partial-disclosure')).not.toBeInTheDocument();
  });

  it('fails a marker-less zero-population bucket to an unavailable gap', () => {
    render(<CostImpactChart data={[point({
      total_cost: 0,
      open_findings: 0,
      open_cost_withheld_count: undefined,
      open_cost_unknown_count: undefined,
    })]} />);
    expect(screen.getByRole('row', { name: /08-01.*estimate unavailable/i })).toBeInTheDocument();
    expect(screen.queryByText('$0')).not.toBeInTheDocument();
    expect(screen.getByTestId('cost-impact-partial-disclosure')).toHaveAttribute(
      'data-cost-state',
      'unavailable',
    );
  });

  it('renders a visible and accessible known-subtotal disclosure for mixed coverage', () => {
    render(<CostImpactChart data={[point({
      total_cost: 400,
      open_findings: 3,
      open_cost_withheld_count: 1,
      open_cost_unknown_count: 1,
    })]} />);
    const disclosure = screen.getByRole('note');
    expect(disclosure).toHaveAttribute('data-cost-state', 'partial');
    expect(disclosure).toHaveTextContent('Known monthly-cost subtotal only.');
    expect(
      screen.getByRole('img', { name: /known open monthly cost grouped by scan date/i })
        .getAttribute('aria-describedby'),
    ).toContain(disclosure.id);
    expect(screen.getByRole('row', {
      name: /08-01.*\$400 known.*estimate withheld for 1 finding.*estimate unavailable for 1 finding/i,
    })).toBeInTheDocument();
  });

  it('turns all-withheld, unknown, and missing-marker legacy buckets into gaps', () => {
    render(<CostImpactChart data={[
      point({
        date: '2026-08-01',
        total_cost: 999,
        open_findings: 2,
        open_cost_withheld_count: 2,
        open_cost_unknown_count: 0,
      }),
      point({
        date: '2026-08-08',
        total_cost: 0,
        open_findings: 1,
        open_cost_withheld_count: 0,
        open_cost_unknown_count: 1,
      }),
      point({
        date: '2026-08-15',
        total_cost: 700,
        open_findings: 2,
        open_cost_withheld_count: undefined,
        open_cost_unknown_count: undefined,
      }),
    ]} />);
    const disclosure = screen.getByTestId('cost-impact-partial-disclosure');
    expect(disclosure).toHaveAttribute('data-cost-state', 'unavailable');
    expect(disclosure).toHaveTextContent('Monthly-cost trend unavailable.');
    expect(screen.getByText('— estimate withheld')).toBeInTheDocument();
    expect(screen.getAllByText('— estimate unavailable')).toHaveLength(2);
    expect(screen.queryByText('$999')).not.toBeInTheDocument();
    expect(screen.queryByText('$700')).not.toBeInTheDocument();
  });

  it('keeps an unavailable populated series unavailable beside a padded empty bucket', () => {
    render(<CostImpactChart data={[
      point({
        date: '2026-07-25',
        total_cost: 0,
        open_findings: 0,
        open_cost_withheld_count: 0,
        open_cost_unknown_count: 0,
      }),
      point({
        total_cost: 999,
        open_findings: 2,
        open_cost_withheld_count: 2,
        open_cost_unknown_count: 0,
      }),
    ]} />);
    const disclosure = screen.getByTestId('cost-impact-partial-disclosure');
    expect(disclosure).toHaveAttribute('data-cost-state', 'unavailable');
    expect(disclosure).toHaveTextContent('Monthly-cost trend unavailable.');
    expect(screen.getByRole('row', { name: /07-25.*\$0/i })).toBeInTheDocument();
    expect(screen.getByRole('row', { name: /08-01.*estimate withheld/i })).toBeInTheDocument();
    expect(screen.queryByText('$999')).not.toBeInTheDocument();
  });

  it('renders neutral unavailable output for explicit and omitted empty data', () => {
    const { rerender } = render(<CostImpactChart data={[]} />);
    expect(screen.getByTestId('cost-impact-empty-state')).toHaveAttribute(
      'data-cost-state',
      'unavailable',
    );
    expect(screen.getByText('Cost timeline data unavailable.')).toBeInTheDocument();
    expect(screen.queryByText(/\$[0-9]/)).not.toBeInTheDocument();
    expect(screen.getAllByRole('row')).toHaveLength(1);

    rerender(<CostImpactChart />);
    expect(screen.getByTestId('cost-impact-empty-state')).toHaveAttribute(
      'data-cost-state',
      'unavailable',
    );
    expect(screen.queryByText(/\$[0-9]/)).not.toBeInTheDocument();
    expect(screen.getAllByRole('row')).toHaveLength(1);
  });
});
