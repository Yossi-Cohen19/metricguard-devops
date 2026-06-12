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
    expect(screen.getByText('SSA proof')).toBeInTheDocument();
    expect(screen.getAllByLabelText('Copy rule id').length).toBeGreaterThan(0);
    expect(screen.getAllByLabelText('Copy file path').length).toBeGreaterThan(0);
    expect(screen.getAllByLabelText('Copy owner').length).toBeGreaterThan(0);
  });
});
