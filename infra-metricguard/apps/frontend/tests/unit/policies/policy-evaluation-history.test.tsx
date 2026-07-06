import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { PolicyEvaluationHistory } from '@/components/dashboard/policies/policy-evaluation-history.client';
import type { PolicyResult } from '@/lib/policies/types';

const routerRefresh = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: routerRefresh }),
}));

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
    routerRefresh.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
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

  it('expands and collapses every grouped repository with the master control', () => {
    const rows = [
      result({ id: 'api-new', repository: 'acme/api', evaluated_at: '2026-07-06T11:00:00.000Z' }),
      result({ id: 'api-old', repository: 'acme/api', evaluated_at: '2026-07-06T10:00:00.000Z' }),
      result({ id: 'web-new', repository: 'acme/web', evaluated_at: '2026-07-06T09:00:00.000Z' }),
      result({ id: 'web-old', repository: 'acme/web', evaluated_at: '2026-07-06T08:00:00.000Z' }),
    ];

    render(<PolicyEvaluationHistory results={rows} />);

    fireEvent.click(screen.getByRole('button', { name: /expand all/i }));
    expect(screen.getAllByText('Showing latest 2 of 2 evaluations')).toHaveLength(2);

    fireEvent.click(screen.getByRole('button', { name: /collapse all/i }));
    expect(screen.queryByText('Showing latest 2 of 2 evaluations')).not.toBeInTheDocument();
  });

  it('shows the clear-history affordance only for admins and refreshes after delete', async () => {
    vi.useRealTimers();
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ deleted: 1, remaining: 0 }), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const rows = [result({ id: 'old', evaluated_at: '2026-03-01T00:00:00.000Z' })];
    const { rerender } = render(<PolicyEvaluationHistory results={rows} />);
    expect(screen.queryByRole('button', { name: /clear history/i })).not.toBeInTheDocument();

    rerender(<PolicyEvaluationHistory results={rows} canClearHistory />);
    fireEvent.click(screen.getByRole('button', { name: /clear history/i }));
    expect(screen.getByText(/CI gate results that already ran are not retroactively changed/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /delete 1 record/i }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0][0]).toBe('/api/proxy/policies/results');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body as string)).toEqual({
      mode: 'older_than',
      older_than_days: 90,
    });
    await waitFor(() => expect(routerRefresh).toHaveBeenCalledTimes(1));
  });
});
