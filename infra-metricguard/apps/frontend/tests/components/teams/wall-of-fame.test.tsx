import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { WallOfFame } from '@/components/dashboard/teams/wall-of-fame';
import type { ResolvedTeam } from '@/lib/teams/resolved';

const resolved: ResolvedTeam[] = [
  { name: 'team-a', display_name: 'Alpha', resolved_cost_per_month: 4200, cost_withheld_count: 0, cost_unknown_count: 0, findings_closed: 8, median_days_to_fix: 3 },
  { name: 'team-b', display_name: 'Bravo', resolved_cost_per_month: 1100, cost_withheld_count: 0, cost_unknown_count: 0, findings_closed: 3, median_days_to_fix: 6 },
];

describe('<WallOfFame />', () => {
  it('renders an --mg-ok-accented section ranking by resolved findings', () => {
    const { container } = render(<WallOfFame teams={resolved} />);
    expect(screen.getByText('Resolved findings')).toBeInTheDocument();
    expect(screen.getByText('Alpha')).toBeInTheDocument();
    expect(screen.getByText(/8 findings closed/)).toBeInTheDocument();
    expect(screen.getByText('8 findings closed · $4,200 prior monthly estimate · 3 days median time-to-fix')).toBeInTheDocument();
    expect(screen.queryByText(/eliminated/i)).not.toBeInTheDocument();
    expect(screen.getByText(/Prior monthly estimates are not booked savings/i)).toBeInTheDocument();
    expect(screen.getByText(/3 days median time-to-fix/)).toBeInTheDocument();
    // accent token check
    expect(container.querySelector('[data-accent="ok"]')).not.toBeNull();
  });

  it('ranks partial rows by known subtotal, labels them known, and leaves unavailable rows unranked', () => {
    const rows: ResolvedTeam[] = [
      { name: 'partial', display_name: 'Partial', resolved_cost_per_month: 5000, cost_withheld_count: 1, cost_unknown_count: 0, findings_closed: 3, median_days_to_fix: 2 },
      { name: 'complete', display_name: 'Complete', resolved_cost_per_month: 4000, cost_withheld_count: 0, cost_unknown_count: 0, findings_closed: 2, median_days_to_fix: 3 },
      { name: 'withheld', display_name: 'Withheld', resolved_cost_per_month: 9000, cost_withheld_count: 2, cost_unknown_count: 0, findings_closed: 2, median_days_to_fix: 4 },
      { name: 'legacy', display_name: 'Legacy', resolved_cost_per_month: 8000, findings_closed: 2, median_days_to_fix: 5 },
    ];
    render(<WallOfFame teams={rows} />);
    expect(screen.getByText(/ranks use known prior-monthly subtotals/i)).toBeInTheDocument();
    expect(screen.getByText(/\$5,000 known/i)).toBeInTheDocument();
    expect(screen.queryByText(/\$9,000|\$8,000/)).toBeNull();
    const unavailableRow = screen.getByText('Withheld').closest('li');
    expect(unavailableRow).toHaveTextContent(/prior monthly estimate:\s*— estimate withheld/i);
    expect(unavailableRow).toHaveTextContent('—');
    expect(unavailableRow).not.toHaveTextContent('#');
  });

  it('qualifies complete ranks when an unranked resolved row is unavailable', () => {
    render(
      <WallOfFame
        teams={[
          ...resolved,
          {
            name: 'withheld',
            display_name: 'Withheld',
            resolved_cost_per_month: 9000,
            cost_withheld_count: 2,
            cost_unknown_count: 0,
            findings_closed: 2,
            median_days_to_fix: 4,
          },
        ]}
      />,
    );
    expect(screen.getByText(/ranks use known prior-monthly subtotals/i)).toBeInTheDocument();
    expect(screen.getByText('Alpha').closest('li')).toHaveTextContent('#1');
    expect(screen.getByText('Withheld').closest('li')).not.toHaveTextContent('#');
  });

  it('uses the normalized subtotal for a complete zero-population row', () => {
    render(
      <WallOfFame
        teams={[
          {
            name: 'stale-zero',
            display_name: 'Stale Zero',
            resolved_cost_per_month: 9000,
            cost_withheld_count: 0,
            cost_unknown_count: 0,
            findings_closed: 0,
            median_days_to_fix: 1,
          },
        ]}
      />,
    );
    expect(
      screen.getByText('0 findings closed · $0 prior monthly estimate · 1 days median time-to-fix'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/\$9,000/)).toBeNull();
  });

  it('renders a neutral unavailable state without teaching a false empty state', () => {
    render(<WallOfFame teams={undefined} />);
    expect(screen.getByText('Resolved findings unavailable.')).toBeInTheDocument();
    expect(screen.queryByText(/No resolved findings yet/i)).toBeNull();
    expect(screen.queryByText(/Sample \(what your wall will look like\)/i)).toBeNull();
  });

  it('renders the encouraging empty state when no teams resolved anything in 90d', () => {
    render(<WallOfFame teams={[]} />);
    expect(screen.getByText(/No resolved findings yet/i)).toBeInTheDocument();
  });

  // Plan 4 Phase 2 Task 8.9 — empty-state teaching copy + sample row so a new
  // org understands what will appear here once teams start resolving findings.
  // Pins:
  //   1. quarterly-review framing copy is present (the "why" of the card).
  //   2. a sample placeholder row appears so the visual rhythm of the card
  //      is taught even when empty.
  //   3. sample row is visually marked as a sample (not real data) — uses
  //      either an "example" / "sample" label or aria-hidden treatment.
  it('teaches the card purpose with a sample row when empty (Task 8.9)', () => {
    render(<WallOfFame teams={[]} />);
    // The card explains WHY it exists — quarterly-review framing.
    expect(screen.getByText(/quarterly review/i)).toBeInTheDocument();
    // A sample row anchors the visual rhythm so the empty state isn't a void.
    expect(screen.getByText(/sample|example/i)).toBeInTheDocument();
  });
});
