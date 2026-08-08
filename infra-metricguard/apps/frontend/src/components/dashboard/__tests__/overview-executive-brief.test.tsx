import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { OverviewExecutiveBrief } from '@/components/dashboard/overview-executive-brief';
import { RiskStrip } from '@/components/strips/risk-strip';
import type { FindingSummary, FinOpsOverview } from '@/lib/api';

const cleanOverview: FinOpsOverview = {
  total_estimated_cost: 0,
  potential_savings: 0,
  resolved_savings: 0,
  open_findings_count: 0,
  open_cost_withheld_count: 0,
  open_cost_unknown_count: 0,
  resolved_findings_count: 0,
  suppressed_count: 0,
  total_scans: 3,
  team_count: 1,
  policy_pass_rate: 1,
  baseline_coverage: 1,
};

describe('<OverviewExecutiveBrief /> clean posture treatment', () => {
  it('uses a calm clean posture label, live pulse, and neutral $0 value', () => {
    render(<OverviewExecutiveBrief overview={cleanOverview} findings={[]} />);

    expect(screen.getByText('Clean Scan Posture')).toBeInTheDocument();
    expect(screen.getByTestId('overview-clean-posture-pulse')).toBeInTheDocument();
    expect(screen.getByText('$0')).toHaveClass('text-neutral-100');
  });

  it('labels an explicit series withhold instead of fabricating a default estimate source', () => {
    const withheld = {
      id: 'finding-withheld',
      repository: 'repo',
      rule_id: 'MG-GO-001',
      estimated_monthly_cost: 0,
      cost_withheld: true,
      display_estimate_source: 'withheld',
    } as FindingSummary;
    render(
      <OverviewExecutiveBrief
        overview={{ ...cleanOverview, open_findings_count: 1, open_cost_withheld_count: 1 }}
        findings={[withheld]}
      />,
    );

    expect(screen.getByText('Series estimates withheld')).toBeInTheDocument();
    expect(screen.queryByText('Default estimates')).not.toBeInTheDocument();
  });

  it('does not celebrate an active real-zero finding as a clean scan', () => {
    const zero = {
      id: 'real-zero',
      repository: 'repo',
      rule_id: 'MG-GO-001',
      estimated_monthly_cost: 0,
      cost_withheld: false,
    } as FindingSummary;
    render(
      <OverviewExecutiveBrief
        overview={{ ...cleanOverview, open_findings_count: 1 }}
        findings={[zero]}
      />,
    );

    expect(screen.getByText('At-risk portfolio')).toBeInTheDocument();
    expect(screen.queryByText('Clean Scan Posture')).not.toBeInTheDocument();
    expect(screen.queryByTestId('overview-clean-posture-pulse')).not.toBeInTheDocument();
    expect(screen.getByTestId('overview-portfolio-cost')).toHaveTextContent('$0');
  });

  it('discloses a known subtotal when overview coverage is partial', () => {
    render(
      <OverviewExecutiveBrief
        overview={{
          ...cleanOverview,
          total_estimated_cost: 125,
          open_findings_count: 3,
          open_cost_withheld_count: 1,
          open_cost_unknown_count: 1,
        }}
        findings={[]}
      />,
    );

    expect(screen.getByTestId('overview-portfolio-cost')).toHaveTextContent(
      '$125 known · estimate withheld for 1 finding; estimate unavailable for 1 finding',
    );
  });
});

describe('<RiskStrip /> calm state gradient', () => {
  it('only renders the background gradient when open waste exists', () => {
    const baseProps = {
      grade: 'A' as const,
      gradeDelta: 0,
      policyPassRate: 1,
      policyPassDelta: 0,
      activeFindingsDelta: 0,
    };

    const { container, rerender } = render(<RiskStrip {...baseProps} activeFindings={0} />);
    expect(container.querySelector('[data-risk-strip-gradient]')).toBeNull();

    rerender(<RiskStrip {...baseProps} activeFindings={2} />);
    expect(container.querySelector('[data-risk-strip-gradient="open-waste"]')).not.toBeNull();
  });
});
