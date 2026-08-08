import { beforeEach, describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { EnhancedFindingsTable } from '@/components/dashboard/enhanced-findings-table';
import type { FindingSummary } from '@/lib/api';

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

vi.mock('@/components/findings/findings-bulk-action-bar.client', () => ({
  FindingsBulkActionBar: () => null,
}));

vi.mock('@/components/findings/finding-row-peek-drawer.client', () => ({
  FindingRowPeekDrawer: () => null,
}));

const finding: FindingSummary = {
  id: 'finding-1',
  rule_id: 'MG-GO-SSA-004',
  severity: 'critical',
  message: 'High-cardinality label reaches a metrics sink.',
  repository: 'checkout-api',
  file_path: 'internal/metrics/orders.go',
  confidence: 0.96,
  estimated_monthly_cost: 4200,
  cost_withheld: false,
  status: 'open',
  owner: '@platform/observability',
  fingerprint: 'fp-1',
  category: 'cardinality',
  created_at: '2026-06-12T10:00:00Z',
  confidence_score: 0.96,
  fix_priority_score: 92,
  fix_effort: 'SIMPLE',
  estimated_fix_minutes: 25,
  cardinality_archetype: 'unbounded user label',
  classification: 'TRUE_DANGER',
  ssa_sink: 'prometheus.CounterVec.WithLabelValues',
  matched_gate: 'ssa_validated',
  cardinality_class: 'HIGH_CARDINALITY',
  engine_confidence: 'high',
  engine_name: 'metricguard-ssa',
  engine_version: '1.9.1',
  label_name: 'user_id',
  metric_name: 'checkout_requests_total',
  metric_cardinality: 1_400_000,
  code_snippet: 'checkoutRequests.WithLabelValues(userID).Inc()',
  taint_path: ['gin.Context.Query("user_id")', 'userID', 'WithLabelValues(userID)'],
  evidence: {
    ssa_trace: ['gin.Context.Query("user_id") reaches prometheus.CounterVec.WithLabelValues'],
    dfa_reasoning: ['No boundedness proof found for user_id'],
  },
};

const needsReviewFinding: FindingSummary = {
  ...finding,
  id: 'finding-review',
  rule_id: 'MG-GO-SSA-005',
  message: 'High-cardinality label needs source review.',
  classification: 'NEEDS_REVIEW',
  matched_gate: 'signal_classifier',
  ssa_sink: undefined,
  estimated_monthly_cost: 9800,
  fingerprint: 'fp-review',
};

describe('<EnhancedFindingsTable /> inspector polish', () => {
  beforeEach(() => {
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
  });

  it('renders copy affordances and the deterministic SSA trace heading', () => {
    render(<EnhancedFindingsTable data={[finding]} licenseKey="mg_test_key" />);

    expect(screen.getByTestId('finding-ssa-trace')).toHaveTextContent('Deterministic SSA Taint Trace');
    expect(screen.getAllByText('True danger · SSA validated gate').length).toBeGreaterThan(0);
    expect(screen.getByTestId('finding-ssa-trace')).toHaveTextContent('Detection');
    expect(screen.getByTestId('finding-ssa-trace')).toHaveTextContent('Classification');
    expect(screen.getByTestId('finding-ssa-trace')).toHaveTextContent('Metric sink');
    expect(screen.getAllByLabelText('Copy rule id').length).toBeGreaterThan(0);
    expect(screen.getAllByLabelText('Copy file path').length).toBeGreaterThan(0);
    expect(screen.getAllByLabelText('Copy owner').length).toBeGreaterThan(0);
  });

  it('renders classification as a primary table badge and sorts true danger first', () => {
    render(<EnhancedFindingsTable data={[needsReviewFinding, finding]} licenseKey="mg_test_key" />);

    const rows = document.querySelectorAll('[data-row-animated]');
    expect(rows[0]).toHaveTextContent('MG-GO-SSA-004');
    expect(rows[0]).toHaveTextContent('True danger');
    expect(rows[1]).toHaveTextContent('MG-GO-SSA-005');
    expect(rows[1]).toHaveTextContent('Needs review');
  });

  it('brings enrichment into the selected-row inspector rail', () => {
    render(<EnhancedFindingsTable data={[finding]} licenseKey="mg_test_key" />);

    expect(screen.getByTestId('finding-inspector-signal-chips')).toHaveTextContent('Label');
    expect(screen.getByTestId('finding-inspector-signal-chips')).toHaveTextContent('user_id');
    expect(screen.getByTestId('finding-inspector-signal-chips')).toHaveTextContent('checkout_requests_total');

    expect(screen.getByTestId('finding-inspector-provenance')).toHaveTextContent('metricguard-ssa 1.9.1');
    expect(screen.getByTestId('finding-inspector-provenance')).toHaveTextContent('SSA validated gate');
    expect(screen.getByTestId('finding-inspector-snippet')).toHaveTextContent('checkoutRequests.WithLabelValues(userID).Inc()');
    expect(screen.getByTestId('finding-inspector-evidence')).toHaveTextContent('gin.Context.Query("user_id")');

    expect(screen.getByText('1,400,000')).toBeInTheDocument();
    expect(screen.getByText('$3')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /open finding/i })).toHaveAttribute('href', '/findings/finding-1');
  });

  it('mutes missing inspector fields instead of promoting placeholder dashes', () => {
    render(
      <EnhancedFindingsTable
        data={[{
          ...finding,
          owner: '',
          metric_cardinality: undefined,
          observed_cardinality: undefined,
          display_estimate_source: 'default',
          display_cardinality: 100_000,
          display_cardinality_source: 'user_id archetype default',
        }]}
        licenseKey="mg_test_key"
      />,
    );

    expect(screen.getByText('Not assigned')).toHaveClass('text-muted-foreground');
    // Lane 37 supersedes the old "No live series data" placeholder: the
    // inspector receives the display-time resolved estimate even without live
    // LCFL telemetry or raw scanner cardinality.
    expect(screen.getAllByText('Default estimate').length).toBeGreaterThan(0);
    expect(screen.getByText('100,000')).toBeInTheDocument();
    expect(screen.getByText('user_id archetype default')).toHaveClass('text-muted-foreground');
    expect(screen.getByText('$42')).toBeInTheDocument();
  });
});
