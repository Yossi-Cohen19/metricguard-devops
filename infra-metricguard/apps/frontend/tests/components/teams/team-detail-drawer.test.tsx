import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { TeamDetailDrawer } from '@/components/dashboard/teams/team-detail-drawer.client';
import type { FindingSummary, TeamSummary } from '@/lib/api';

// Stub the SSA chip from Plan 2 Inc 1 — it ships independently;
// here we only assert the drawer mounts it for SSA-validated rows.
// Note: the real export is `FindingRowSSAChip` (all-caps SSA) and its
// props are camelCase {classification, ssaSink, engineName}. The mock
// returns the chip element only when its props match the production
// gate (classification === 'TRUE_DANGER' && ssaSink truthy), mirroring
// the real component's self-gating so the drawer's render contract is
// the only thing under test.
vi.mock('@/components/findings/finding-row-ssa-chip.client', () => ({
  FindingRowSSAChip: ({
    classification,
    ssaSink,
    engineName,
  }: {
    classification?: string;
    ssaSink?: string;
    engineName?: string;
  }) => {
    if (classification !== 'TRUE_DANGER' || !ssaSink) return null;
    return (
      <span data-testid="ssa-chip" data-engine={engineName} data-sink={ssaSink}>
        SSA
      </span>
    );
  },
}));

const team: TeamSummary = {
  name: 'team-payments',
  display_name: 'Payments',
  total_findings: 12,
  critical_count: 4,
  high_count: 6,
  estimated_cost: 5200,
  cost_withheld_count: 0,
  cost_unknown_count: 0,
  top_repository: 'orders-api',
};

const findings: FindingSummary[] = [
  // Note: real shape carries extra fields; only the ones the drawer reads matter.
  {
    id: 'f1',
    rule_id: 'MG-GO-001',
    severity: 'critical',
    message: 'Unbounded user_id label',
    repository: 'orders-api',
    file_path: 'svc/handler.go',
    confidence: 'high',
    estimated_monthly_cost: 2000,
    cost_withheld: false,
    status: 'open',
    owner: 'team-payments',
    fingerprint: 'fp1',
    category: 'cardinality',
    created_at: '2026-05-01T00:00:00Z',
    classification: 'TRUE_DANGER',
    ssa_sink: 'prometheus.NewCounterVec',
  } as unknown as FindingSummary,
  {
    id: 'f2',
    rule_id: 'MG-GO-002',
    severity: 'high',
    message: 'Unbounded req.id label',
    repository: 'orders-api',
    file_path: 'svc/middleware.go',
    confidence: 'medium',
    estimated_monthly_cost: 1800,
    cost_withheld: false,
    status: 'open',
    owner: 'team-payments',
    fingerprint: 'fp2',
    category: 'cardinality',
    created_at: '2026-05-02T00:00:00Z',
  } as unknown as FindingSummary,
  {
    id: 'f3',
    rule_id: 'MG-PY-DFA-004',
    severity: 'high',
    message: 'tenant_id flows into otel counter',
    repository: 'orders-api',
    file_path: 'svc/billing.py',
    confidence: 'high',
    estimated_monthly_cost: 900,
    cost_withheld: false,
    status: 'open',
    owner: 'team-payments',
    fingerprint: 'fp3',
    category: 'cardinality',
    created_at: '2026-05-03T00:00:00Z',
  } as unknown as FindingSummary,
];

describe('<TeamDetailDrawer />', () => {
  it('does not render any content when team is null', () => {
    render(
      <TeamDetailDrawer team={null} findings={[]} onOpenChange={vi.fn()} loading={false} />,
    );
    expect(screen.queryByText(/Top repos/i)).toBeNull();
  });

  it('renders the team header + top repos + top rules + top 3 findings', async () => {
    render(
      <TeamDetailDrawer
        team={team}
        findings={findings}
        onOpenChange={vi.fn()}
        loading={false}
      />,
    );
    await waitFor(() => {
      expect(screen.getByText('Payments')).toBeInTheDocument();
    });
    expect(screen.getByText('team-payments · $5,200/mo · 12 findings')).toBeInTheDocument();
    expect(screen.getAllByText('orders-api').length).toBeGreaterThan(0);
    // top rules derived from findings frequency — all 3 present (each
    // rule_id appears at least once in the Top rules list and once
    // again as the rule_id label on the corresponding Top-3 finding).
    expect(screen.getAllByText('MG-GO-001').length).toBeGreaterThan(0);
    expect(screen.getAllByText('MG-GO-002').length).toBeGreaterThan(0);
    expect(screen.getAllByText('MG-PY-DFA-004').length).toBeGreaterThan(0);
  });

  it('fails the aggregate header unavailable without changing per-finding tri-state values', async () => {
    render(
      <TeamDetailDrawer
        team={{ ...team, estimated_cost: 9999, cost_withheld_count: team.total_findings }}
        findings={findings}
        onOpenChange={vi.fn()}
        loading={false}
      />,
    );
    await waitFor(() => expect(screen.getByText('Payments')).toBeInTheDocument());
    expect(screen.getByText(/estimate withheld/i)).toBeInTheDocument();
    expect(screen.queryByText(/\$9,999/)).toBeNull();
    expect(screen.getByText('$2,000/mo')).toBeInTheDocument();
  });

  it('uses the normalized subtotal for a complete zero-population aggregate', async () => {
    render(
      <TeamDetailDrawer
        team={{
          ...team,
          total_findings: 0,
          estimated_cost: 9999,
          cost_withheld_count: 0,
          cost_unknown_count: 0,
        }}
        findings={[]}
        onOpenChange={vi.fn()}
        loading={false}
      />,
    );
    await waitFor(() => expect(screen.getByText('Payments')).toBeInTheDocument());
    expect(screen.getByText('team-payments · $0/mo · 0 findings')).toBeInTheDocument();
    expect(screen.queryByText(/\$9,999/)).toBeNull();
  });

  it('shows an SSA chip on findings that carry a non-empty ssa_sink', async () => {
    render(
      <TeamDetailDrawer
        team={team}
        findings={findings}
        onOpenChange={vi.fn()}
        loading={false}
      />,
    );
    await waitFor(() => {
      const chips = screen.getAllByTestId('ssa-chip');
      expect(chips).toHaveLength(1); // only f1 has ssa_sink
      expect(chips[0]).toHaveAttribute('data-sink', 'prometheus.NewCounterVec');
    });
  });

  it('shows skeleton placeholders when loading=true and findings are empty', async () => {
    render(
      <TeamDetailDrawer
        team={team}
        findings={[]}
        onOpenChange={vi.fn()}
        loading={true}
      />,
    );
    await waitFor(() => {
      expect(screen.getAllByTestId('drawer-skeleton').length).toBeGreaterThan(0);
    });
  });
});
