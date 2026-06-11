import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { OverviewExecutiveBrief } from '@/components/dashboard/overview-executive-brief';
import type { FindingSummary, FinOpsOverview } from '@/lib/api';

const overview: FinOpsOverview = {
  total_estimated_cost: 0,
  potential_savings: 0,
  resolved_savings: 0,
  open_findings_count: 0,
  resolved_findings_count: 0,
  suppressed_count: 0,
  total_scans: 2,
  team_count: 0,
  policy_pass_rate: 0,
  baseline_coverage: 0,
};

describe('<OverviewExecutiveBrief /> CTA routing', () => {
  it('sends clean-scan CI onboarding to the Settings license and CI snippets section', () => {
    render(<OverviewExecutiveBrief overview={overview} findings={[]} />);
    expect(screen.getByRole('link', { name: /wire the next ci scan/i })).toHaveAttribute(
      'href',
      '/settings#license-key',
    );
  });

  it('sends populated accounts to the highest-cost finding', () => {
    const findings: FindingSummary[] = [
      {
        id: 'low',
        rule_id: 'MG-GO-SSA-001',
        severity: 'high',
        message: 'low',
        repository: 'repo',
        file_path: 'a.go',
        confidence: 0.9,
        estimated_monthly_cost: 50,
        status: 'open',
        owner: '',
        fingerprint: 'fp-low',
        category: '',
        created_at: '2026-06-11',
      },
      {
        id: 'expensive',
        rule_id: 'MG-GO-SSA-004',
        severity: 'critical',
        message: 'expensive',
        repository: 'repo',
        file_path: 'b.go',
        confidence: 0.99,
        estimated_monthly_cost: 5000,
        status: 'open',
        owner: '',
        fingerprint: 'fp-high',
        category: '',
        created_at: '2026-06-11',
      },
    ];

    render(<OverviewExecutiveBrief overview={overview} findings={findings} />);
    expect(screen.getByRole('link', { name: /open highest roi finding/i })).toHaveAttribute(
      'href',
      '/findings/expensive',
    );
  });
});
