import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { PolicyEvaluationHistory } from '@/components/dashboard/policies/policy-evaluation-history.client';
import type { PolicyResult } from '@/lib/policies/types';

function result(overrides: Partial<PolicyResult>): PolicyResult {
  return {
    id: 'pol-1',
    report_id: 'rep-1',
    org_id: 'org-1',
    policy_hash: 'abcdef1234567890',
    passed: false,
    violations: [{
      rule: 'cost.max_daily_usd',
      message: 'FAILED - 80 findings at or above HIGH',
      threshold: '80',
      actual: '81',
      finding_ids: ['f-1', 'f-2'],
    }],
    evaluated_at: '2026-07-06T10:00:00.000Z',
    repository: 'acme/api',
    ...overrides,
  };
}

describe('PolicyEvaluationHistory', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-06T12:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows one latest row per repo and reveals additional repos with Show more', () => {
    const rows = Array.from({ length: 12 }, (_, i) =>
      result({
        id: `repo-${i}`,
        repository: `acme/repo-${i}`,
        evaluated_at: new Date(Date.UTC(2026, 6, 6, 12, 0, 0) - i * 60_000).toISOString(),
      }),
    );

    render(<PolicyEvaluationHistory results={rows} />);

    expect(screen.getByText('acme/repo-0')).toBeInTheDocument();
    expect(screen.getByText('acme/repo-9')).toBeInTheDocument();
    expect(screen.queryByText('acme/repo-10')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /show more/i }));
    expect(screen.getByText('acme/repo-10')).toBeInTheDocument();
    expect(screen.getByText('acme/repo-11')).toBeInTheDocument();
  });

  it('renders redacted repository labels without breaking related-findings links', () => {
    render(<PolicyEvaluationHistory results={[result({ repository: 'redacted' })]} />);

    expect(screen.getByText('Redacted repository')).toBeInTheDocument();
    const link = screen.getByRole('link', { name: /view 2 findings/i });
    expect(link).toHaveAttribute('href', expect.stringContaining('repository=redacted'));
    expect(link).toHaveAttribute('href', expect.stringContaining('finding_ids=f-1%2Cf-2'));
  });

  it('expands repo history, collapses consecutive identical entries, and preserves entry links', () => {
    const rows = [
      result({ id: 'new-1', evaluated_at: '2026-07-06T11:00:00.000Z' }),
      result({ id: 'new-2', evaluated_at: '2026-07-06T10:30:00.000Z' }),
      result({
        id: 'old-pass',
        passed: true,
        violations: [],
        evaluated_at: '2026-07-06T09:00:00.000Z',
      }),
    ];

    render(<PolicyEvaluationHistory results={rows} />);
    fireEvent.click(screen.getByRole('button', { name: /history/i }));

    expect(screen.getByText('Showing latest 3 of 3 evaluations')).toBeInTheDocument();
    expect(screen.getByText('x2')).toBeInTheDocument();
    const links = screen.getAllByRole('link', { name: /view 2 findings/i });
    expect(links.length).toBeGreaterThanOrEqual(2);
    expect(links[1]).toHaveAttribute('href', expect.stringContaining('/findings?'));
  });
});
