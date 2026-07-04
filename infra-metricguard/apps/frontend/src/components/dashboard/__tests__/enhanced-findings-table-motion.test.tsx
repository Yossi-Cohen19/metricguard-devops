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

// useReducedMotion is the gate; flip it per-suite below.
const reducedMotion = vi.hoisted(() => ({ value: false }));
vi.mock('motion/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('motion/react')>();
  return {
    ...actual,
    useReducedMotion: () => reducedMotion.value,
  };
});

function makeFinding(i: number): FindingSummary {
  return {
    id: `finding-${i}`,
    rule_id: `MG-GO-SSA-00${i}`,
    severity: 'critical',
    message: `Finding number ${i} reaches a metrics sink.`,
    repository: 'checkout-api',
    file_path: `internal/metrics/orders-${i}.go`,
    confidence: 0.96,
    estimated_monthly_cost: 4200 + i,
    status: 'open',
    owner: '@platform/observability',
    fingerprint: `fp-${i}`,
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
}

const fixtures = [makeFinding(1), makeFinding(2), makeFinding(3), makeFinding(4)];

function stubMatchMedia(reduce: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: query.includes('prefers-reduced-motion') ? reduce : false,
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

describe('<EnhancedFindingsTable /> row motion', () => {
  beforeEach(() => {
    reducedMotion.value = false;
    stubMatchMedia(false);
  });

  it('renders every row through an animated wrapper without dropping content', () => {
    render(<EnhancedFindingsTable data={fixtures} licenseKey="mg_test_key" />);

    // One animated wrapper per data row.
    const animatedRows = document.querySelectorAll('[data-row-animated]');
    expect(animatedRows.length).toBe(fixtures.length);

    // Content is NOT dropped by the animation — every finding's rule id renders.
    for (const f of fixtures) {
      expect(screen.getAllByText(f.rule_id).length).toBeGreaterThan(0);
    }
  });

  it('keeps all 14 header columns intact', () => {
    render(<EnhancedFindingsTable data={fixtures} licenseKey="mg_test_key" />);
    // 14 columns: select + rule + classification + severity + repository +
    // location + owner + fix-roi + est.cost + confidence + LCFL + priority +
    // effort + status.
    const headerCells = document.querySelectorAll('thead th');
    expect(headerCells.length).toBe(14);
  });

  it('under prefers-reduced-motion, animated rows render with no entrance offset', () => {
    reducedMotion.value = true;
    stubMatchMedia(true);

    render(<EnhancedFindingsTable data={fixtures} licenseKey="mg_test_key" />);

    const animatedRows = document.querySelectorAll('[data-row-animated]');
    expect(animatedRows.length).toBe(fixtures.length);

    // Final static state: rows are fully visible, no residual translate.
    for (const row of Array.from(animatedRows)) {
      const el = row as HTMLElement;
      // opacity resolved to 1 (no fade-in offset left behind)
      expect(el.style.opacity === '' || el.style.opacity === '1').toBe(true);
      // no leftover transform offset
      const t = el.style.transform;
      expect(t === '' || t === 'none' || /translate(?:Y|3d)?\([^)]*0(?:px)?[^)]*\)/.test(t)).toBe(true);
    }

    // Content still renders.
    for (const f of fixtures) {
      expect(screen.getAllByText(f.rule_id).length).toBeGreaterThan(0);
    }
  });
});
