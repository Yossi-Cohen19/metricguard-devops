import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { BundleCard } from '@/components/credits/bundle-card.client';

// Plan 4 Phase 3 Inc 13 Task 13.11 — JetBrains Mono + tabular-nums on
// /credits pricing numerals. The font-mono token maps to --font-mono
// (JetBrains Mono) loaded in app/layout.tsx. We assert the className
// carries both `font-mono` AND `tabular-nums` so the numerals stay on a
// stable grid across the bundle ladder.

describe('<BundleCard /> pricing typography (Inc 13 Task 13.11)', () => {
  it('renders the lead per-scan price with font-mono + tabular-nums', () => {
    render(
      <BundleCard
        size={25}
        price={400}
        label="25 credits"
        perScan="$16.00"
        discount="36%"
        recommended
        demoted={false}
        savingsUsd={225}
      />,
    );
    const lead = screen.getByTestId('bundle-card-25-lead-price');
    expect(lead.className).toContain('font-mono');
    expect(lead.className).toContain('tabular-nums');
    expect(lead.textContent).toContain('$16/credit');
  });

  it('renders the total price line with a blue font-mono+tabular-nums span around the total', () => {
    render(
      <BundleCard
        size={5}
        price={100}
        label="5 credits"
        perScan="$20.00"
        discount={null}
        recommended={false}
        demoted={false}
        savingsUsd={25}
      />,
    );
    const total = screen.getByTestId('bundle-card-5-total-price');
    // The total-price line wraps the $100 total in a blue font-mono+tabular-nums span.
    const numeral = total.querySelector('span.font-mono.tabular-nums');
    expect(numeral).not.toBeNull();
    expect(numeral!.className).toContain('text-primary');
    expect(numeral!.textContent).toContain('$100 total');
  });

  it('renders a baseline pricing line for the single-credit card so prices align', () => {
    render(
      <BundleCard
        size={1}
        price={25}
        label="1 credit"
        perScan="$25.00"
        discount={null}
        recommended={false}
        demoted={false}
        savingsUsd={0}
      />,
    );
    expect(screen.getByTestId('bundle-card-1-savings')).toHaveTextContent(
      /baseline single-credit pricing/i,
    );
  });

  it('applies font-mono+tabular-nums consistently on the compact ramp', () => {
    render(
      <BundleCard
        size={10}
        price={175}
        label="10 credits"
        perScan="$17.50"
        discount="30%"
        recommended={false}
        demoted={false}
        savingsUsd={75}
      />,
    );
    const lead = screen.getByTestId('bundle-card-10-lead-price');
    expect(lead.className).toContain('font-mono');
    expect(lead.className).toContain('tabular-nums');
    expect(lead.className).toContain('text-2xl');
  });

  it('pins derived savings chips for the live ladder', () => {
    for (const [size, price, perScan, savings] of [
      [5, 100, '$20.00', 25],
      [10, 175, '$17.50', 75],
      [25, 400, '$16.00', 225],
      [50, 750, '$15.00', 500],
    ] as const) {
      const { unmount } = render(
        <BundleCard
          size={size}
          price={price}
          label={`${size} credits`}
          perScan={perScan}
          discount={null}
          recommended={false}
          demoted={false}
          savingsUsd={savings}
        />,
      );
      expect(screen.getByTestId(`bundle-card-${size}-savings`)).toHaveTextContent(
        `Save $${savings} vs single-credit pricing`,
      );
      unmount();
    }
  });
});
