import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CostEstimateValue } from '@/components/findings/cost-estimate-value';
import {
  costCoverageText,
  costState,
  overviewCostCoverage,
  summarizeCostCoverage,
} from '@/lib/findings/cost-state';

describe('monetary cost availability contract', () => {
  it.each([
    [{ estimated_monthly_cost: 25, cost_withheld: false }, 'stated'],
    [{ estimated_monthly_cost: 0, cost_withheld: false }, 'stated'],
    [{ estimated_monthly_cost: 999, cost_withheld: true }, 'withheld'],
    [{ estimated_monthly_cost: 0, cost_withheld: null }, 'unknown'],
    [{ estimated_monthly_cost: 0 }, 'unknown'],
  ] as const)('classifies %o as %s', (input, expected) => {
    expect(costState(input)).toBe(expected);
  });

  it('keeps a known subtotal and discloses withheld and unknown rows', () => {
    const coverage = summarizeCostCoverage([
      { estimated_monthly_cost: 400, cost_withheld: false },
      { estimated_monthly_cost: 900, cost_withheld: true },
      { estimated_monthly_cost: 0, cost_withheld: null },
    ]);

    expect(coverage).toEqual({
      knownTotal: 400,
      knownCount: 1,
      withheldCount: 1,
      unknownCount: 1,
      totalCount: 3,
    });
    expect(costCoverageText('$400/mo', coverage)).toBe(
      '$400/mo known · estimate withheld for 1 finding; estimate unavailable for 1 finding',
    );
  });

  it('renders all-withheld and unknown coverage as distinct unavailable states', () => {
    const { rerender } = render(
      <CostEstimateValue
        formattedKnownValue="$0"
        coverage={overviewCostCoverage({ knownTotal: 0, totalCount: 2, withheldCount: 2, unknownCount: 0 })}
      />,
    );
    expect(screen.getByText('— estimate withheld')).toHaveAttribute('data-cost-state', 'unavailable');

    rerender(
      <CostEstimateValue
        formattedKnownValue="$0"
        coverage={overviewCostCoverage({ knownTotal: 0, totalCount: 1, withheldCount: 0, unknownCount: 1 })}
      />,
    );
    expect(screen.getByText('— estimate unavailable')).toBeInTheDocument();
  });

  it('preserves both counters when every row is unavailable but the causes are mixed', () => {
    const coverage = summarizeCostCoverage([
      { estimated_monthly_cost: 900, cost_withheld: true },
      { estimated_monthly_cost: 0, cost_withheld: null },
    ]);
    expect(costCoverageText('$0', coverage)).toBe(
      '— estimate unavailable · estimate withheld for 1 finding; estimate unavailable for 1 finding',
    );
  });
});
