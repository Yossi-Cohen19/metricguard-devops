import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CostEstimateValue } from '@/components/findings/cost-estimate-value';
import {
  aggregateCostCoverage,
  costCoverageComplete,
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

  it('preserves complete stated positive and stated zero aggregate values', () => {
    expect(aggregateCostCoverage({
      knownTotal: 425,
      totalCount: 2,
      withheldCount: 0,
      unknownCount: 0,
    })).toEqual({
      knownTotal: 425,
      knownCount: 2,
      withheldCount: 0,
      unknownCount: 0,
      totalCount: 2,
    });
    expect(costCoverageText('$425', aggregateCostCoverage({
      knownTotal: 425,
      totalCount: 2,
      withheldCount: 0,
      unknownCount: 0,
    }))).toBe('$425');
    expect(costCoverageText('$0', aggregateCostCoverage({
      knownTotal: 0,
      totalCount: 1,
      withheldCount: 0,
      unknownCount: 0,
    }))).toBe('$0');
  });

  it('distinguishes mixed, all-withheld, and all-unknown aggregate coverage', () => {
    expect(costCoverageText('$300', aggregateCostCoverage({
      knownTotal: 300,
      totalCount: 3,
      withheldCount: 1,
      unknownCount: 1,
    }))).toBe('$300 known · estimate withheld for 1 finding; estimate unavailable for 1 finding');
    expect(costCoverageText('$999', aggregateCostCoverage({
      knownTotal: 999,
      totalCount: 2,
      withheldCount: 2,
      unknownCount: 0,
    }))).toBe('— estimate withheld');
    expect(costCoverageText('$0', aggregateCostCoverage({
      knownTotal: 0,
      totalCount: 2,
      withheldCount: 0,
      unknownCount: 2,
    }))).toBe('— estimate unavailable');
  });

  it('fails missing or malformed runtime markers to unknown coverage', () => {
    const legacy = aggregateCostCoverage({ knownTotal: 700, totalCount: 2 });
    expect(legacy).toEqual({
      knownTotal: 700,
      knownCount: 0,
      withheldCount: 0,
      unknownCount: 2,
      totalCount: 2,
    });
    expect(costCoverageComplete(legacy)).toBe(false);
    expect(costCoverageText('$700', legacy)).toBe('— estimate unavailable');

    const malformed = aggregateCostCoverage({
      knownTotal: 700,
      totalCount: 2,
      withheldCount: -1,
      unknownCount: 0.5,
    });
    expect(costCoverageComplete(malformed)).toBe(false);
    expect(malformed.knownCount).toBe(0);
    expect(malformed.unknownCount).toBeGreaterThan(0);

    const contradictory = aggregateCostCoverage({
      knownTotal: 0,
      totalCount: 1,
      withheldCount: 2,
      unknownCount: 0,
    });
    expect(contradictory.knownCount).toBe(0);
    expect(contradictory.unknownCount).toBeGreaterThan(0);
  });

  it('treats an explicitly marked empty aggregate bucket as complete zero', () => {
    const empty = aggregateCostCoverage({
      knownTotal: 0,
      totalCount: 0,
      withheldCount: 0,
      unknownCount: 0,
    });
    expect(empty).toEqual({
      knownTotal: 0,
      knownCount: 0,
      withheldCount: 0,
      unknownCount: 0,
      totalCount: 0,
    });
    expect(costCoverageComplete(empty)).toBe(true);
    expect(costCoverageText('$0', empty)).toBe('$0');
  });

  it('fails a marker-less zero-population legacy aggregate to unknown', () => {
    const legacyEmpty = aggregateCostCoverage({ knownTotal: 0, totalCount: 0 });
    expect(legacyEmpty.knownCount).toBe(0);
    expect(legacyEmpty.unknownCount).toBeGreaterThan(0);
    expect(costCoverageComplete(legacyEmpty)).toBe(false);
    expect(costCoverageText('$0', legacyEmpty)).toBe('— estimate unavailable');
  });
});
