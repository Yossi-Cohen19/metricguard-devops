import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { WallOfFame } from '@/components/dashboard/teams/wall-of-fame';
import type { ResolvedTeam } from '@/lib/teams/resolved';

const resolved: ResolvedTeam[] = [
  { name: 'team-a', display_name: 'Alpha', resolved_cost_per_month: 4200, findings_closed: 8, median_days_to_fix: 3 },
  { name: 'team-b', display_name: 'Bravo', resolved_cost_per_month: 1100, findings_closed: 3, median_days_to_fix: 6 },
];

describe('<WallOfFame />', () => {
  it('renders an --mg-ok-accented section with trophy ranking by resolved cost', () => {
    const { container } = render(<WallOfFame teams={resolved} />);
    expect(screen.getByText('Wall of Fame')).toBeInTheDocument();
    expect(screen.getByText('Alpha')).toBeInTheDocument();
    expect(screen.getByText(/\$4,200 eliminated/)).toBeInTheDocument();
    expect(screen.getByText(/8 findings closed/)).toBeInTheDocument();
    expect(screen.getByText(/3 days median time-to-fix/)).toBeInTheDocument();
    // accent token check
    expect(container.querySelector('[data-accent="ok"]')).not.toBeNull();
  });

  it('renders the encouraging empty state when no teams resolved anything in 90d', () => {
    render(<WallOfFame teams={[]} />);
    expect(screen.getByText(/No fixes shipped yet/i)).toBeInTheDocument();
  });
});
