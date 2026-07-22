import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { CouponTable } from '../coupon-table';

// CouponTable now renders <CouponStatusToggle/> (a client component wiring the
// G1 coupon-revocation route), which calls useRouter. Mocking the router lets
// the existing assertions below keep testing exactly what they tested before.
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), replace: vi.fn(), push: vi.fn() }),
}));


const makeRows = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    code: `CODE${i + 1}`,
    credits_per_use: 3,
    redeemed: 1,
    credits_granted: 3,
    active: true,
    expired: false,
    expires_at: '2027-01-01T00:00:00Z',
  }));

describe('CouponTable — overflow + scroll affordance (GAP 3)', () => {
  it('renders the first row visible above fold when rows > 0', () => {
    render(
      <CouponTable
        rows={makeRows(1)}
        totalRedemptions={1}
        totalCreditsGranted={3}
      />,
    );
    expect(screen.getByText('CODE1')).toBeTruthy();
  });

  it('caps body height (max-h-64) and adds bottom fade overlay when > 4 rows', () => {
    render(
      <CouponTable
        rows={makeRows(6)}
        totalRedemptions={6}
        totalCreditsGranted={18}
      />,
    );
    const body = screen.getByTestId('coupon-table-body');
    expect(body.className).toMatch(/max-h-64/);
    expect(screen.getByTestId('coupon-table-fade')).toBeTruthy();
    const chip = screen.getByTestId('coupon-table-overflow-chip');
    expect(chip.textContent).toMatch(/Scroll for 2 more/);
  });

  it('omits overflow chip + fade when rows <= 4', () => {
    render(
      <CouponTable
        rows={makeRows(3)}
        totalRedemptions={3}
        totalCreditsGranted={9}
      />,
    );
    expect(screen.queryByTestId('coupon-table-fade')).toBeNull();
    expect(screen.queryByTestId('coupon-table-overflow-chip')).toBeNull();
  });

  it('renders the empty-state message when rows.length === 0', () => {
    render(
      <CouponTable rows={[]} totalRedemptions={0} totalCreditsGranted={0} />,
    );
    expect(screen.getByText('No coupons defined yet.')).toBeTruthy();
  });
});
