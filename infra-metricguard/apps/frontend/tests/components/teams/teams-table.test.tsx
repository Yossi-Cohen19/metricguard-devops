import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TeamsTable } from '@/components/dashboard/teams/teams-table.client';
import type { TeamSummary } from '@/lib/api';

const teams: TeamSummary[] = [
  { name: 'team-a', display_name: 'Alpha', total_findings: 10, critical_count: 2, high_count: 3, estimated_cost: 4000, top_repository: 'svc-a' },
  { name: 'team-b', display_name: 'Bravo', total_findings: 6, critical_count: 1, high_count: 1, estimated_cost: 1200, top_repository: 'svc-b' },
  { name: 'team-c', display_name: 'Charlie', total_findings: 2, critical_count: 0, high_count: 0, estimated_cost: 0, top_repository: 'svc-c' },
];
const prev = teams.map((t) => ({ ...t, estimated_cost: t.estimated_cost / 2 }));

describe('<TeamsTable />', () => {
  it('renders the ranks 4-N teams skipping the top-3 podium', () => {
    // 5 teams total: ranks 4 + 5 appear here (top 3 live in PodiumHero)
    const five: TeamSummary[] = [
      ...teams,
      { name: 'team-d', display_name: 'Delta', total_findings: 1, critical_count: 0, high_count: 0, estimated_cost: 50, top_repository: 'svc-d' },
      { name: 'team-e', display_name: 'Echo', total_findings: 1, critical_count: 0, high_count: 0, estimated_cost: 20, top_repository: 'svc-e' },
    ];
    render(<TeamsTable teams={five} previousTeams={prev} onRowClick={vi.fn()} />);
    expect(screen.queryByText('Alpha')).toBeNull(); // rank 1 → podium
    expect(screen.queryByText('Bravo')).toBeNull(); // rank 2 → podium
    expect(screen.queryByText('Charlie')).toBeNull(); // rank 3 → podium
    expect(screen.getByText('Delta')).toBeInTheDocument();
    expect(screen.getByText('Echo')).toBeInTheDocument();
  });

  it('renders a delta chip per row when previousTeams is provided', () => {
    const five: TeamSummary[] = [
      ...teams,
      { name: 'team-d', display_name: 'Delta', total_findings: 1, critical_count: 0, high_count: 0, estimated_cost: 50, top_repository: 'svc-d' },
    ];
    render(<TeamsTable teams={five} previousTeams={prev} onRowClick={vi.fn()} />);
    const row = screen.getByRole('row', { name: /delta/i });
    expect(within(row).getByTestId('delta-chip')).toBeInTheDocument();
  });

  it('fires onRowClick with the clicked team', async () => {
    const user = userEvent.setup();
    const onRowClick = vi.fn();
    const five: TeamSummary[] = [
      ...teams,
      { name: 'team-d', display_name: 'Delta', total_findings: 1, critical_count: 0, high_count: 0, estimated_cost: 50, top_repository: 'svc-d' },
    ];
    render(<TeamsTable teams={five} previousTeams={undefined} onRowClick={onRowClick} />);
    await user.click(screen.getByRole('row', { name: /delta/i }));
    expect(onRowClick).toHaveBeenCalledWith(expect.objectContaining({ name: 'team-d' }));
  });

  it('renders an empty-state line when only top 3 exist', () => {
    render(<TeamsTable teams={teams} previousTeams={undefined} onRowClick={vi.fn()} />);
    expect(screen.getByText(/All ranked teams shown in the impact cards above/i)).toBeInTheDocument();
  });
});
