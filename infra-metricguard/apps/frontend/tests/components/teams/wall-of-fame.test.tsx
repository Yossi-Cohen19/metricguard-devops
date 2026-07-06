import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { WallOfFame } from '@/components/dashboard/teams/wall-of-fame';
import type { ResolvedTeam } from '@/lib/teams/resolved';

const resolved: ResolvedTeam[] = [
  { name: 'team-a', display_name: 'Alpha', resolved_cost_per_month: 4200, findings_closed: 8, median_days_to_fix: 3 },
  { name: 'team-b', display_name: 'Bravo', resolved_cost_per_month: 1100, findings_closed: 3, median_days_to_fix: 6 },
];

describe('<WallOfFame />', () => {
  it('renders an --mg-ok-accented section ranking by resolved findings', () => {
    const { container } = render(<WallOfFame teams={resolved} />);
    expect(screen.getByText('Resolved findings')).toBeInTheDocument();
    expect(screen.getByText('Alpha')).toBeInTheDocument();
    expect(screen.getByText(/8 findings closed/)).toBeInTheDocument();
    expect(screen.getByText(/\$4,200 prior monthly estimate/)).toBeInTheDocument();
    expect(screen.queryByText(/eliminated/i)).not.toBeInTheDocument();
    expect(screen.getByText(/3 days median time-to-fix/)).toBeInTheDocument();
    // accent token check
    expect(container.querySelector('[data-accent="ok"]')).not.toBeNull();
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
