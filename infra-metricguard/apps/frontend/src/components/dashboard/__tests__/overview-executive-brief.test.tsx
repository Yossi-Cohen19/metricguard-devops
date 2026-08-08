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
      display_estimate_source: 'withheld',
    } as FindingSummary;
    render(
      <OverviewExecutiveBrief
        overview={{ ...cleanOverview, open_findings_count: 1 }}
        findings={[withheld]}
      />,
    );

    expect(screen.getByText('Series estimates withheld')).toBeInTheDocument();
    expect(screen.queryByText('Default estimates')).not.toBeInTheDocument();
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
