import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Building2, UserPlus } from 'lucide-react';
import { FinOpsDebtHero } from '@/components/admin/finops-debt-hero';
import { AdminKPI } from '@/components/admin/admin-kpi';
import { CouponTable } from '@/components/admin/coupon-table';
import { AdminHeader } from '@/components/admin/admin-header';
import { ZeroStateChip } from '@/components/admin/zero-state-chip';
import { aggregateCostCoverage } from '@/lib/findings/cost-state';

// CouponTable now renders <CouponStatusToggle/> (a client component wiring the
// G1 coupon-revocation route), which calls useRouter. Mocking the router lets
// the existing assertions below keep testing exactly what they tested before.
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), replace: vi.fn(), push: vi.fn() }),
}));


/**
 * Inc 12 Task 12.9 — composite smoke pin.
 *
 * Renders every Inc 12 admin component side-by-side so a future change
 * that breaks one component without touching its own unit test still
 * fails this integration test. Asserts the cinematic-D hero treatment,
 * editorial-scale numerals, drill-down chevrons, zero-state empathy
 * chip, and absence of the U+1F451 system emoji across the surface.
 */
describe('/admin Inc 12 composite smoke', () => {
  it('renders the full Inc 12 admin component surface together', () => {
    render(
      <div>
        <AdminHeader />
        <FinOpsDebtHero
          wasteUsd={49000}
          savedUsd={0}
          wasteCoverage={aggregateCostCoverage({
            knownTotal: 49000,
            totalCount: 1,
            withheldCount: 0,
            unknownCount: 0,
          })}
          savedCoverage={aggregateCostCoverage({
            knownTotal: 0,
            totalCount: 0,
            withheldCount: 0,
            unknownCount: 0,
          })}
        />
        <AdminKPI
          title="Total Organisations"
          value="7"
          icon={Building2}
          href="/admin/orgs"
        />
        <AdminKPI
          title="New Orgs (7d)"
          value="0"
          icon={UserPlus}
          zeroState={{ label: 'Last signup: 4d ago' }}
        />
        <AdminKPI
          title="MRR"
          value="$750"
          animatedNumeric={{ value: 999, prefix: '$' }}
        />
        <CouponTable
          rows={[
            {
              code: 'LAUNCH50',
              credits_per_use: 3,
              redeemed: 1,
              credits_granted: 3,
              active: true,
              expired: false,
              expires_at: '2027-01-01',
            },
          ]}
          totalRedemptions={1}
          totalCreditsGranted={3}
        />
        <ZeroStateChip label="standalone smoke" />
      </div>,
    );

    // Header — Lucide Crown, no U+1F451 emoji glyph anywhere.
    expect(screen.getByText('Super Admin')).toBeTruthy();
    expect(screen.queryByText('\u{1F451}')).toBeNull();

    // FinOps Debt — cinematic hero with complete caption.
    expect(screen.getByTestId('finops-debt-numeral').className).toMatch(
      /admin-hero-numeral/,
    );
    expect(screen.getByTestId('finops-debt-caption').textContent).toMatch(
      /customer savings available/,
    );

    // Editorial-scale KPI numeral.
    const kpiValues = screen.getAllByTestId('admin-kpi-value');
    expect(kpiValues.length).toBeGreaterThan(0);
    expect(kpiValues[0].className).toMatch(/admin-kpi-numeral/);

    // Drill-down chevron present on the linked KPI (Total Organisations).
    expect(screen.getAllByTestId('admin-kpi-chevron').length).toBeGreaterThan(0);

    // Zero-state empathy — at least the standalone chip + the New Orgs (7d) chip.
    expect(screen.getAllByTestId('zero-state-chip').length).toBeGreaterThanOrEqual(2);

    // Coupon table first row visible above the fold.
    expect(screen.getByText('LAUNCH50')).toBeTruthy();
  });
});
