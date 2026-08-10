import { render, screen, within } from '@testing-library/react';
import { describe, it, expect, beforeAll } from 'vitest';
import { FinopsDebtTimeline, type FinopsDebtPoint } from '@/components/charts/finops-debt-timeline.client';

// jsdom has no ResizeObserver — recharts ResponsiveContainer relies on it.
beforeAll(() => {
  (globalThis as { ResizeObserver: unknown }).ResizeObserver = class {
    observe() { /* noop */ }
    unobserve() { /* noop */ }
    disconnect() { /* noop */ }
  };
});

const complete = (
  date: string,
  totalCost: number,
  findingCount = 1,
): FinopsDebtPoint => ({
  date,
  totalCost,
  findingCount,
  withheldCount: 0,
  unknownCount: 0,
});

describe('FinopsDebtTimeline monetary coverage', () => {
  it('preserves complete stated dollar text and renders only the open-cost series', () => {
    render(<FinopsDebtTimeline data={[
      complete('2026-05-01', 32000),
      complete('2026-05-15', 41000),
      complete('2026-05-31', 47283),
    ]} />);

    expect(screen.getByRole('img', { name: /finops debt timeline area chart/i })).toBeInTheDocument();
    const table = screen.getByRole('table', { name: /known open monthly cost grouped by scan date/i });
    expect(within(table).getByText('$47,283')).toBeInTheDocument();
    expect(within(table).queryByRole('columnheader', { name: /resolved/i })).not.toBeInTheDocument();
    expect(screen.queryByTestId('finops-debt-partial-disclosure')).not.toBeInTheDocument();
  });

  it('keeps stated zero and an empty bucket as complete $0 values', () => {
    render(<FinopsDebtTimeline data={[
      complete('2026-05-01', 0, 1),
      {
        date: '2026-05-08',
        totalCost: 0,
        findingCount: 0,
        withheldCount: 0,
        unknownCount: 0,
      },
    ]} />);

    const rows = screen.getAllByRole('row');
    expect(rows).toHaveLength(3);
    expect(rows[1]).toHaveTextContent('$0');
    expect(rows[2]).toHaveTextContent('$0');
    expect(screen.getByText('Known monthly cost is $0 across these buckets.')).toBeInTheDocument();
    expect(screen.queryByTestId('finops-debt-partial-disclosure')).not.toBeInTheDocument();
  });

  it('discloses mixed coverage visibly and accessibly while keeping the known subtotal', () => {
    render(<FinopsDebtTimeline data={[
      {
        date: '2026-05-01',
        totalCost: 400,
        findingCount: 3,
        withheldCount: 1,
        unknownCount: 1,
      },
    ]} />);

    const disclosure = screen.getByRole('note');
    expect(disclosure).toHaveAttribute('data-cost-state', 'partial');
    expect(disclosure).toHaveTextContent('Known monthly-cost subtotal only.');
    expect(disclosure).toHaveTextContent('Estimate withheld for 1 finding.');
    expect(disclosure).toHaveTextContent('Estimate unavailable for 1 finding.');
    expect(screen.getByLabelText(/finops debt timeline — 30 day window/i)).toHaveAttribute(
      'aria-describedby',
      disclosure.id,
    );
    expect(screen.getByRole('row', {
      name: /may 1.*\$400 known.*estimate withheld for 1 finding.*estimate unavailable for 1 finding/i,
    })).toBeInTheDocument();
  });

  it('turns an all-withheld bucket into a gap and never exposes its stale numeric subtotal', () => {
    render(<FinopsDebtTimeline data={[
      {
        date: '2026-05-01',
        totalCost: 999,
        findingCount: 2,
        withheldCount: 2,
        unknownCount: 0,
      },
    ]} />);

    expect(screen.getByRole('row', { name: /may 1.*estimate withheld/i })).toBeInTheDocument();
    expect(screen.queryByText('$999')).not.toBeInTheDocument();
    expect(screen.getByTestId('finops-debt-partial-disclosure')).toHaveAttribute(
      'data-cost-state',
      'unavailable',
    );
    expect(screen.getByTestId('finops-debt-partial-disclosure')).toHaveTextContent(
      'buckets without a stated cost are shown as gaps',
    );
  });

  it('keeps an unavailable populated series unavailable when padded empty buckets are present', () => {
    render(<FinopsDebtTimeline data={[
      {
        date: '2026-04-24',
        totalCost: 0,
        findingCount: 0,
        withheldCount: 0,
        unknownCount: 0,
      },
      {
        date: '2026-05-01',
        totalCost: 999,
        findingCount: 2,
        withheldCount: 2,
        unknownCount: 0,
      },
    ]} />);

    const disclosure = screen.getByTestId('finops-debt-partial-disclosure');
    expect(disclosure).toHaveAttribute('data-cost-state', 'unavailable');
    expect(disclosure).toHaveTextContent('Monthly-cost trend unavailable.');
    expect(screen.getByRole('row', { name: /apr 24.*\$0/i })).toBeInTheDocument();
    expect(screen.getByRole('row', { name: /may 1.*estimate withheld/i })).toBeInTheDocument();
    expect(screen.queryByText('$999')).not.toBeInTheDocument();
  });

  it('fails explicit unknown and missing-marker legacy buckets to unavailable gaps', () => {
    render(<FinopsDebtTimeline data={[
      {
        date: '2026-05-01',
        totalCost: 0,
        findingCount: 1,
        withheldCount: 0,
        unknownCount: 1,
      },
      {
        date: '2026-05-08',
        totalCost: 700,
        findingCount: 2,
      },
    ]} />);

    expect(screen.getAllByText('— estimate unavailable')).toHaveLength(2);
    expect(screen.queryByText('$700')).not.toBeInTheDocument();
    expect(screen.getByTestId('finops-debt-partial-disclosure')).toHaveAttribute(
      'data-cost-state',
      'unavailable',
    );
  });

  it('uses a neutral unavailable state for an absent timeline rather than a zero-cost posture', () => {
    render(<FinopsDebtTimeline data={[]} />);
    expect(screen.getByText('Cost timeline data unavailable.').parentElement).toHaveAttribute(
      'data-cost-state',
      'unavailable',
    );
    expect(screen.queryByText(/known monthly cost is \$0/i)).not.toBeInTheDocument();
  });
});
