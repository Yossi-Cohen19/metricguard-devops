import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { TeamsKpiStrip } from '@/components/dashboard/teams/teams-kpi-strip';
import type { TeamSummary } from '@/lib/api';

const current: TeamSummary[] = [
  { name: 'a', display_name: 'A', total_findings: 5, critical_count: 1, high_count: 2, estimated_cost: 4000, cost_withheld_count: 0, cost_unknown_count: 0, top_repository: 'r1' },
  { name: 'b', display_name: 'B', total_findings: 3, critical_count: 0, high_count: 1, estimated_cost: 0, cost_withheld_count: 0, cost_unknown_count: 0, top_repository: 'r2' },
  { name: 'c', display_name: 'C', total_findings: 0, critical_count: 0, high_count: 0, estimated_cost: 0, cost_withheld_count: 0, cost_unknown_count: 0, top_repository: '' },
];
const previous: TeamSummary[] = [
  { name: 'a', display_name: 'A', total_findings: 4, critical_count: 1, high_count: 1, estimated_cost: 3000, cost_withheld_count: 0, cost_unknown_count: 0, top_repository: 'r1' },
  { name: 'b', display_name: 'B', total_findings: 2, critical_count: 0, high_count: 0, estimated_cost: 500, cost_withheld_count: 0, cost_unknown_count: 0, top_repository: 'r2' },
  { name: 'c', display_name: 'C', total_findings: 0, critical_count: 0, high_count: 0, estimated_cost: 0, cost_withheld_count: 0, cost_unknown_count: 0, top_repository: '' },
];

describe('<TeamsKpiStrip />', () => {
  it('renders 4 KPI tiles: Estimated Team Waste, Teams Tracked, Open Findings, Clean Teams', () => {
    render(<TeamsKpiStrip teams={current} previousTeams={previous} />);
    expect(screen.getByText('Estimated Team Waste')).toBeInTheDocument();
    expect(screen.getByText('Teams Tracked')).toBeInTheDocument();
    expect(screen.getByText('Open Findings')).toBeInTheDocument();
    expect(screen.getByText('Clean Teams')).toBeInTheDocument();
  });

  it('Total Debt sums current cost across teams and renders an upward delta vs previous', () => {
    render(<TeamsKpiStrip teams={current} previousTeams={previous} />);
    expect(screen.getByText('$4,000/mo')).toBeInTheDocument();
    const tiles = screen.getAllByTestId('delta-chip');
    // 4000 vs 3500 => up 500
    expect(tiles[0]).toHaveTextContent('↑ $500 vs last period');
  });

  it('Clean Teams requires zero findings and complete coverage, not numeric zero alone', () => {
    render(<TeamsKpiStrip teams={current} previousTeams={previous} />);
    // Team B has active findings at a stated $0; only empty Team C is clean.
    expect(screen.getByText('1')).toBeInTheDocument();
    expect(screen.getByText(/No open findings with complete cost coverage/i)).toBeInTheDocument();
  });

  it('shows a known aggregate and suppresses only the currency delta when either period is partial', () => {
    const partial = current.map((row) => row.name === 'a'
      ? { ...row, total_findings: 6, cost_unknown_count: 1 }
      : row);
    render(<TeamsKpiStrip teams={partial} previousTeams={previous} />);
    expect(screen.getByText(/\$4,000\/mo known/i)).toBeInTheDocument();
    expect(screen.getByText(/cost coverage unavailable/i)).toBeInTheDocument();
    // Team, finding, and clean comparisons remain independent.
    expect(screen.getAllByTestId('delta-chip')).toHaveLength(3);
  });

  it('does not expose a stale positive total when all costs are withheld', () => {
    const withheld = [
      { ...current[0], estimated_cost: 9000, cost_withheld_count: 5, cost_unknown_count: 0 },
    ];
    render(<TeamsKpiStrip teams={withheld} previousTeams={undefined} />);
    expect(screen.getByText('— estimate withheld')).toBeInTheDocument();
    expect(screen.queryByText(/\$9,000/)).toBeNull();
  });

  it('omits delta chips when previousTeams is undefined (period selector unavailable)', () => {
    render(<TeamsKpiStrip teams={current} previousTeams={undefined} />);
    expect(screen.queryAllByTestId('delta-chip')).toHaveLength(0);
  });

  // Plan 4 Phase 2 Task 8.5 — previousTeams = [] means "the prior-period
  // request succeeded but returned no rows" (brand-new tenant, period before
  // first scan, etc.). In that case the strip MUST render faded
  // "— no prior data" chips so managers see "no comparison available" instead
  // of a misleading "↑ $4,000 vs last period" calculated against zero.
  it('renders faded "— no prior data" chips when previousTeams is an empty array', () => {
    render(<TeamsKpiStrip teams={current} previousTeams={[]} />);
    const chips = screen.queryAllByTestId('delta-chip');
    expect(chips.length).toBe(4);
    for (const chip of chips) {
      expect(chip).toHaveTextContent('— no prior data');
      expect(chip.className).toMatch(/text-muted-foreground\/50/);
      expect(chip.className).toMatch(/italic/);
    }
  });
});
