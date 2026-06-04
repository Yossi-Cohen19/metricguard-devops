import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { LedgerTable } from '@/components/credits/ledger-table.client';

const EMPTY = { purchases: [], coupons: [], reservations: [], balanceNow: 0 };

describe('LedgerTable empty state (Plan 4 Inc 10 Task 4)', () => {
  it('renders an inline empty-state row when there are no ledger entries', () => {
    render(<LedgerTable input={EMPTY} demoMode={false} />);
    const row = screen.getByTestId('ledger-empty-row');
    expect(row.textContent).toMatch(/no ledger entries yet/i);
    expect(row.textContent).toMatch(/purchases, coupons, and in-flight reservations will appear here/i);
  });

  it('does not render the empty-state row when at least one entry exists', () => {
    render(
      <LedgerTable
        input={{
          purchases: [],
          coupons: [{ code: 'X', credits: 1, redeemed_at: '2026-05-15T09:00:00Z' }],
          reservations: [],
          balanceNow: 1,
        }}
        demoMode={false}
      />,
    );
    expect(screen.queryByTestId('ledger-empty-row')).toBeNull();
  });
});
