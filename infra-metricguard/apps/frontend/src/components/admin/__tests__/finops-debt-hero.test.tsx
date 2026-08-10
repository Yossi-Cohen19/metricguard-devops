import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { aggregateCostCoverage } from '@/lib/findings/cost-state';
import { FinOpsDebtHero } from '../finops-debt-hero';

const completeCoverage = (knownTotal: number, totalCount: number) =>
  aggregateCostCoverage({
    knownTotal,
    totalCount,
    withheldCount: 0,
    unknownCount: 0,
  });

const completeProps = {
  wasteUsd: 49000,
  savedUsd: 0,
  wasteCoverage: completeCoverage(49000, 4),
  savedCoverage: completeCoverage(0, 0),
};

describe('FinOpsDebtHero — Spec 1 §5.2 cinematic-D moment', () => {
  it('renders the dollar amount with admin-hero-numeral class (64-84px Inter 900)', () => {
    render(<FinOpsDebtHero {...completeProps} />);
    const numeral = screen.getByTestId('finops-debt-numeral');
    expect(numeral.className).toMatch(/admin-hero-numeral/);
    expect(numeral.textContent).toMatch(/\$49,000/);
  });

  it('applies the danger-glow shadow utility (admin-hero-danger-glow)', () => {
    render(<FinOpsDebtHero {...completeProps} />);
    expect(screen.getByTestId('finops-debt-numeral').className).toMatch(/admin-hero-danger-glow/);
  });

  it('renders scanlines decorative overlay (data-scanlines)', () => {
    render(<FinOpsDebtHero {...completeProps} />);
    expect(screen.getByTestId('finops-debt-scanlines')).toBeTruthy();
  });

  it('preserves the exact complete AnimatedNumeral branch and caption', () => {
    render(<FinOpsDebtHero {...completeProps} />);
    const caption = screen.getByTestId('finops-debt-caption').textContent || '';
    expect(screen.getByTestId('animated-numeral')).toHaveAttribute('aria-label', '$49,000');
    expect(caption).toBe('$0 of $49,000 resolved → $49,000 in customer savings available');
  });

  it('falls back to span-2 grid cell class for hero-strip cell', () => {
    const { container } = render(<FinOpsDebtHero {...completeProps} />);
    expect(container.firstChild).toHaveProperty('className');
    expect((container.firstChild as HTMLElement).className).toMatch(/(col-span-2|sm:col-span-2|lg:col-span-2)/);
  });

  it('renders open mixed coverage and resolved complete coverage independently', () => {
    render(
      <FinOpsDebtHero
        wasteUsd={400}
        savedUsd={100}
        wasteCoverage={aggregateCostCoverage({
          knownTotal: 400,
          totalCount: 3,
          withheldCount: 1,
          unknownCount: 1,
        })}
        savedCoverage={completeCoverage(100, 1)}
      />,
    );

    expect(screen.getByTestId('finops-debt-waste-value')).toHaveAttribute(
      'data-cost-state',
      'partial',
    );
    expect(screen.getByTestId('finops-debt-waste-value')).toHaveTextContent(
      '$400 known · estimate withheld for 1 finding; estimate unavailable for 1 finding',
    );
    expect(screen.getByTestId('finops-debt-heading')).toHaveTextContent(
      'Known FinOps Debt Subtotal',
    );
    expect(screen.getByTestId('finops-debt-saved-value')).toHaveAttribute(
      'data-cost-state',
      'stated',
    );
    expect(screen.getByTestId('finops-debt-saved-value')).toHaveTextContent('$100');
    expect(screen.queryByText(/in customer savings available/i)).not.toBeInTheDocument();
    expect(screen.getByTestId('finops-debt-remaining-unavailable')).toBeVisible();
  });

  it('never renders stale positive values when either side is all-withheld', () => {
    const { rerender } = render(
      <FinOpsDebtHero
        wasteUsd={49000}
        savedUsd={100}
        wasteCoverage={aggregateCostCoverage({
          knownTotal: 49000,
          totalCount: 2,
          withheldCount: 2,
          unknownCount: 0,
        })}
        savedCoverage={completeCoverage(100, 1)}
      />,
    );

    expect(screen.getByTestId('finops-debt-waste-value')).toHaveTextContent(
      '— estimate withheld',
    );
    expect(screen.getByTestId('finops-debt-heading')).toHaveTextContent(
      'FinOps Debt Estimate Unavailable',
    );
    expect(screen.getByTestId('finops-debt-numeral')).toHaveAttribute(
      'aria-label',
      'FinOps Debt Estimate Unavailable: — estimate withheld',
    );
    expect(screen.getByTestId('finops-debt-hero')).not.toHaveTextContent('$49,000');

    rerender(
      <FinOpsDebtHero
        wasteUsd={400}
        savedUsd={12000}
        wasteCoverage={completeCoverage(400, 1)}
        savedCoverage={aggregateCostCoverage({
          knownTotal: 12000,
          totalCount: 2,
          withheldCount: 2,
          unknownCount: 0,
        })}
      />,
    );

    expect(screen.getByTestId('finops-debt-saved-value')).toHaveTextContent(
      '— estimate withheld',
    );
    expect(screen.getByTestId('finops-debt-hero')).not.toHaveTextContent('$12,000');
    expect(screen.queryByText(/in customer savings available/i)).not.toBeInTheDocument();
  });

  it('fails a legacy aggregate with missing markers to visible unavailable coverage', () => {
    render(
      <FinOpsDebtHero
        wasteUsd={700}
        savedUsd={0}
        wasteCoverage={aggregateCostCoverage({ knownTotal: 700, totalCount: 2 })}
        savedCoverage={completeCoverage(0, 0)}
      />,
    );

    expect(screen.getByTestId('finops-debt-waste-value')).toHaveAttribute(
      'data-cost-state',
      'unavailable',
    );
    expect(screen.getByTestId('finops-debt-waste-value')).toHaveTextContent(
      '— estimate unavailable',
    );
    expect(screen.getByTestId('finops-debt-heading')).toHaveTextContent(
      'FinOps Debt Estimate Unavailable',
    );
    expect(screen.getByTestId('finops-debt-hero')).not.toHaveTextContent('$700');
    expect(screen.getByTestId('finops-debt-remaining-unavailable')).toBeVisible();
  });
});
