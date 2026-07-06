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

  it('single issue checkbox toggles all line IDs and composes with select all', () => {
    render(<EnhancedFindingsTable data={rows} licenseKey="mg_test_key" />);

    const firstCheckbox = screen.getByLabelText('Select issue MG-GO-SSA-004');
    fireEvent.click(firstCheckbox);
    expect(screen.getByLabelText('Select issue MG-GO-SSA-004')).toHaveAttribute('aria-checked', 'true');
    expect(screen.getAllByText(/1 issue · 1 line selected/).length).toBeGreaterThan(0);

    fireEvent.click(screen.getByLabelText('Select all visible issue lines'));
    expect(screen.getAllByText(/3 issue[s]? · 3 lines selected/).length).toBeGreaterThan(0);

    fireEvent.click(screen.getByLabelText('Select issue MG-GO-SSA-004'));
    expect(screen.getByLabelText('Select issue MG-GO-SSA-004')).toHaveAttribute('aria-checked', 'false');
    expect(screen.getAllByText(/2 issue[s]? · 2 lines selected/).length).toBeGreaterThan(0);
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

    fireEvent.click(screen.getByLabelText('Select all visible issue lines'));
    fireEvent.click(screen.getAllByRole('button', { name: /^Suppress$/ })[0]);

    await waitFor(() => expect(bulkUpdateFindingsAction).toHaveBeenCalledTimes(3));
    expect(vi.mocked(bulkUpdateFindingsAction).mock.calls.map(([ids]) => ids.length))
      .toEqual([100, 100, 29]);
    for (const [ids, status] of vi.mocked(bulkUpdateFindingsAction).mock.calls) {
      expect(ids.length).toBeLessThanOrEqual(100);
      expect(status).toBe('suppressed');
    }
  });

  it('renders one issue row for the check.py 629/637/645 line cluster and expands all lines', () => {
    const datadogRows = [
      finding({
        id: 'dd-629',
        rule_id: 'MG-STAT-PY-001',
        repository: 'DataDog/integrations-extras.git',
        file_path: 'check.py',
        start_line: 629,
        fingerprint: 'fp-line-629',
        classification: 'NEEDS_REVIEW',
        code_snippet: 'self.gauge(metric, value, tags=[tag_629])',
      }),
      finding({
        id: 'dd-637',
        rule_id: 'MG-STAT-PY-001',
        repository: 'DataDog/integrations-extras.git',
        file_path: 'check.py',
        start_line: 637,
        fingerprint: 'fp-line-637',
        classification: 'NEEDS_REVIEW',
        code_snippet: 'self.gauge(metric, value, tags=[tag_637])',
      }),
      finding({
        id: 'dd-645',
        rule_id: 'MG-STAT-PY-001',
        repository: 'DataDog/integrations-extras.git',
        file_path: 'check.py',
        start_line: 645,
        fingerprint: 'fp-line-645',
        classification: 'TRUE_DANGER',
        code_snippet: 'self.gauge(metric, value, tags=[tag_645])',
      }),
    ];
    render(<EnhancedFindingsTable data={datadogRows} licenseKey="mg_test_key" />);

    expect(screen.getAllByTestId('finding-row-peek-trigger')).toHaveLength(1);

    const firstAnimatedRow = document.querySelector('[data-row-animated]');
    expect(firstAnimatedRow).not.toBeNull();
    fireEvent.click(firstAnimatedRow!);

    const expansion = screen.getByTestId('finding-issue-observations');
    expect(within(expansion).getByText('3 lines')).toBeInTheDocument();
    expect(within(expansion).getByText('check.py:629')).toBeInTheDocument();
    expect(within(expansion).getByText('check.py:637')).toBeInTheDocument();
    expect(within(expansion).getByText('check.py:645')).toBeInTheDocument();
    expect(within(expansion).getByText('self.gauge(metric, value, tags=[tag_629])')).toBeInTheDocument();
    expect(within(expansion).getByText('self.gauge(metric, value, tags=[tag_637])')).toBeInTheDocument();
    expect(within(expansion).getByText('self.gauge(metric, value, tags=[tag_645])')).toBeInTheDocument();
  });

  it('bulk suppress on one issue row submits every underlying line ID', async () => {
    vi.mocked(bulkUpdateFindingsAction).mockResolvedValue({ success: true, updated: 3 });
    const datadogRows = [629, 637, 645].map((line) =>
      finding({
        id: `dd-${line}`,
        rule_id: 'MG-STAT-PY-001',
        repository: 'DataDog/integrations-extras.git',
        file_path: 'check.py',
        start_line: line,
        fingerprint: `fp-line-${line}`,
        classification: line === 645 ? 'TRUE_DANGER' : 'NEEDS_REVIEW',
      }),
    );

    render(<EnhancedFindingsTable data={datadogRows} licenseKey="mg_test_key" />);

    fireEvent.click(screen.getByLabelText('Select issue MG-STAT-PY-001'));
    expect(screen.getAllByText(/1 issue · 3 lines selected/).length).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByRole('button', { name: /^Suppress$/ })[0]);

    await waitFor(() => expect(bulkUpdateFindingsAction).toHaveBeenCalledTimes(1));
    expect(vi.mocked(bulkUpdateFindingsAction).mock.calls[0]?.[0].slice().sort())
      .toEqual(['dd-629', 'dd-637', 'dd-645']);
    expect(vi.mocked(bulkUpdateFindingsAction).mock.calls[0]?.[1]).toBe('suppressed');
  });
});
