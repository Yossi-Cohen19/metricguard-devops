import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { EnhancedFindingsTable } from '@/components/dashboard/enhanced-findings-table';
import type { FindingSummary } from '@/lib/api';
import { bulkUpdateFindingsAction } from '@/lib/actions';

const nav = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => nav,
  usePathname: () => '/findings',
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('@/lib/actions', () => ({
  bulkUpdateFindingsAction: vi.fn(),
}));

vi.mock('@/components/findings/finding-row-ssa-chip.client', () => ({
  FindingRowSSAChip: () => <span data-testid="mock-ssa-chip" />,
}));

vi.mock('@/components/findings/findings-filter-palette.client', () => ({
  FindingsFilterPalette: () => <button type="button">Filters</button>,
}));

vi.mock('@/components/findings/findings-active-filter-pills.client', () => ({
  FindingsActiveFilterPills: () => null,
}));

vi.mock('@/components/findings/finding-row-peek-drawer.client', () => ({
  FindingRowPeekDrawer: () => null,
}));

function stubMatchMedia() {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: query.includes('prefers-reduced-motion'),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

function finding(partial: Partial<FindingSummary>): FindingSummary {
  return {
    id: 'finding-1',
    rule_id: 'MG-GO-SSA-004',
    severity: 'critical',
    message: 'High-cardinality label reaches a metrics sink.',
    repository: 'checkout-api',
    file_path: 'internal/metrics/orders.go',
    start_line: 12,
    end_line: 12,
    confidence: 0.96,
    estimated_monthly_cost: 4200,
    status: 'open',
    owner: '@platform/observability',
    fingerprint: 'issue-fp',
    category: 'cardinality',
    created_at: '2026-06-12T10:00:00Z',
    classification: 'TRUE_DANGER',
    matched_gate: 'ssa_validated',
    ssa_sink: 'prometheus.CounterVec.WithLabelValues',
    code_snippet: 'checkoutRequests.WithLabelValues(userID).Inc()',
    ...partial,
  };
}

const rows = [
  finding({
    id: 'td-1',
    rule_id: 'MG-GO-SSA-004',
    severity: 'critical',
    file_path: 'internal/a.go',
    start_line: 12,
    classification: 'TRUE_DANGER',
    code_snippet: 'counter.WithLabelValues(userID).Inc()',
  }),
  finding({
    id: 'nr-1',
    rule_id: 'MG-GO-SSA-005',
    severity: 'high',
    file_path: 'internal/b.go',
    start_line: 24,
    classification: 'NEEDS_REVIEW',
    matched_gate: 'signal_classifier',
    ssa_sink: undefined,
    code_snippet: 'histogram.WithLabelValues(accountID).Observe(v)',
    estimated_monthly_cost: 2800,
  }),
  finding({
    id: 'noise-1',
    rule_id: 'MG-GO-SSA-006',
    severity: 'medium',
    file_path: 'internal/c.go',
    start_line: 30,
    classification: 'NOISE',
    matched_gate: 'bounded_enum',
    ssa_sink: undefined,
    code_snippet: 'counter.WithLabelValues(enumValue).Inc()',
    estimated_monthly_cost: 100,
  }),
];

describe('<EnhancedFindingsTable /> interactions', () => {
  beforeEach(() => {
    nav.push.mockClear();
    nav.replace.mockClear();
    nav.refresh.mockClear();
    vi.mocked(bulkUpdateFindingsAction).mockReset();
    stubMatchMedia();
  });

  it('single row checkbox toggles selection and composes with select all', () => {
    render(<EnhancedFindingsTable data={rows} licenseKey="mg_test_key" />);

    const firstCheckbox = screen.getByLabelText('Select finding MG-GO-SSA-004');
    fireEvent.click(firstCheckbox);
    expect(screen.getByLabelText('Select finding MG-GO-SSA-004')).toHaveAttribute('aria-checked', 'true');
    expect(screen.getAllByText('1 selected').length).toBeGreaterThan(0);

    fireEvent.click(screen.getByLabelText('Select all rows'));
    expect(screen.getAllByText('3 selected').length).toBeGreaterThan(0);

    fireEvent.click(screen.getByLabelText('Select finding MG-GO-SSA-004'));
    expect(screen.getByLabelText('Select finding MG-GO-SSA-004')).toHaveAttribute('aria-checked', 'false');
    expect(screen.getAllByText('2 selected').length).toBeGreaterThan(0);
  });

  it('chunks select-all bulk actions before invoking the browser-facing server action', async () => {
    vi.mocked(bulkUpdateFindingsAction).mockResolvedValue({ success: true, updated: 100 });
    const manyRows = Array.from({ length: 229 }, (_, i) =>
      finding({
        id: `bulk-${i}`,
        rule_id: `MG-GO-BULK-${i}`,
        fingerprint: `bulk-fp-${i}`,
      }),
    );

    render(<EnhancedFindingsTable data={manyRows} licenseKey="mg_test_key" />);

    fireEvent.click(screen.getByLabelText('Select all rows'));
    fireEvent.click(screen.getAllByRole('button', { name: /^Suppress$/ })[0]);

    await waitFor(() => expect(bulkUpdateFindingsAction).toHaveBeenCalledTimes(3));
    expect(vi.mocked(bulkUpdateFindingsAction).mock.calls.map(([ids]) => ids.length))
      .toEqual([100, 100, 29]);
    for (const [ids, status] of vi.mocked(bulkUpdateFindingsAction).mock.calls) {
      expect(ids.length).toBeLessThanOrEqual(100);
      expect(status).toBe('suppressed');
    }
  });

  it('expands an issue row into all TRUE_DANGER and NEEDS_REVIEW observation lines for the fingerprint', () => {
    render(<EnhancedFindingsTable data={rows} licenseKey="mg_test_key" />);

    const firstAnimatedRow = document.querySelector('[data-row-animated]');
    expect(firstAnimatedRow).not.toBeNull();
    fireEvent.click(firstAnimatedRow!);

    const expansion = screen.getByTestId('finding-issue-observations');
    expect(within(expansion).getByText('2 TD/NR')).toBeInTheDocument();
    expect(within(expansion).getByText('internal/a.go:12')).toBeInTheDocument();
    expect(within(expansion).getByText('internal/b.go:24')).toBeInTheDocument();
    expect(within(expansion).getByText('counter.WithLabelValues(userID).Inc()')).toBeInTheDocument();
    expect(within(expansion).getByText('histogram.WithLabelValues(accountID).Observe(v)')).toBeInTheDocument();
    expect(within(expansion).queryByText('internal/c.go:30')).not.toBeInTheDocument();
  });
});
