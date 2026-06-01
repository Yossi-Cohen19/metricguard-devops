import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { TeamsKpiStrip } from '@/components/dashboard/teams/teams-kpi-strip';
import type { TeamSummary } from '@/lib/api';

const current: TeamSummary[] = [
  { name: 'a', display_name: 'A', total_findings: 5, critical_count: 1, high_count: 2, estimated_cost: 4000, top_repository: 'r1' },
  { name: 'b', display_name: 'B', total_findings: 3, critical_count: 0, high_count: 1, estimated_cost: 0, top_repository: 'r2' },
];
const previous: TeamSummary[] = [
  { name: 'a', display_name: 'A', total_findings: 4, critical_count: 1, high_count: 1, estimated_cost: 3000, top_repository: 'r1' },
  { name: 'b', display_name: 'B', total_findings: 2, critical_count: 0, high_count: 0, estimated_cost: 500, top_repository: 'r2' },
];

describe('<TeamsKpiStrip />', () => {
  it('renders 4 KPI tiles: Total Debt, Teams Tracked, Open Findings, Clean Teams', () => {
    render(<TeamsKpiStrip teams={current} previousTeams={previous} />);
    expect(screen.getByText('Total Team Debt')).toBeInTheDocument();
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

  it('Clean Teams uses the SELECTED-PERIOD definition (zero waste in current snapshot)', () => {
    render(<TeamsKpiStrip teams={current} previousTeams={previous} />);
    // current: team b cost=0 => 1 clean
    expect(screen.getByText('1')).toBeInTheDocument();
  });

  it('omits delta chips when previousTeams is undefined (period selector unavailable)', () => {
    render(<TeamsKpiStrip teams={current} previousTeams={undefined} />);
    expect(screen.queryAllByTestId('delta-chip')).toHaveLength(0);
  });
});
