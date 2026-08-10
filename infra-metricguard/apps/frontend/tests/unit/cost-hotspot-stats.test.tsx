import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { RepositoryCost } from '@/lib/api';

// D2 — count-up stat cells above the cost-hotspot treemap. useCountUp snaps to
// the target under prefers-reduced-motion. jsdom has no real matchMedia, so we
// force the reduced-motion branch — this both makes the static final state
// deterministic AND pins the reduced-motion contract (the rendered values are
// the exact targets on first render, no rAF dependency).
vi.mock('motion/react', async () => {
  const actual = await vi.importActual<typeof import('motion/react')>('motion/react');
  return { ...actual, useReducedMotion: () => true };
});

import { CostHotspotStats } from '@/components/charts/cost-hotspot-stats.client';

const REPOS: RepositoryCost[] = [
  { repository: 'acme/billing', total_cost: 1000, cost_withheld_count: 0, cost_unknown_count: 0, finding_count: 3, critical_count: 2, high_count: 1 },
  { repository: 'acme/api', total_cost: 420, cost_withheld_count: 0, cost_unknown_count: 0, finding_count: 5, critical_count: 0, high_count: 2 },
];

describe('CostHotspotStats', () => {
  it('renders total monthly cost, repo count, and finding total (reduced-motion → exact targets)', () => {
    // useReducedMotion → true (mocked above) makes useCountUp snap to target on
    // first render, so this is also the static final-state pin.
    render(<CostHotspotStats repos={REPOS} />);
    expect(screen.getByText('$1,420')).toBeInTheDocument();
    expect(screen.getByText('2')).toBeInTheDocument();
    expect(screen.getByText('8')).toBeInTheDocument();
  });

  it('renders the three stat labels', () => {
    render(<CostHotspotStats repos={REPOS} />);
    expect(screen.getByText('Monthly cost at risk')).toBeInTheDocument();
    expect(screen.getByText('Repositories analyzed')).toBeInTheDocument();
    expect(screen.getByText('Findings')).toBeInTheDocument();
  });

  it('handles an empty repo list without throwing', () => {
    render(<CostHotspotStats repos={[]} />);
    expect(screen.getByText('$0')).toBeInTheDocument();
    expect(screen.getAllByText('0').length).toBeGreaterThanOrEqual(2);
  });

  it('renders an active complete zero as an honest stated $0', () => {
    render(<CostHotspotStats repos={[{
      repository: 'acme/zero', total_cost: 0, cost_withheld_count: 0, cost_unknown_count: 0,
      finding_count: 3, critical_count: 0, high_count: 1,
    }]} />);
    expect(screen.getByText('$0')).toHaveAttribute('data-cost-state', 'stated');
  });

  it('renders a mixed portfolio as a known subtotal with both disclosures', () => {
    render(<CostHotspotStats repos={[{
      repository: 'acme/mixed', total_cost: 500, cost_withheld_count: 1, cost_unknown_count: 1,
      finding_count: 4, critical_count: 1, high_count: 1,
    }]} />);
    const amount = screen.getByText(/\$500 known/i);
    expect(amount).toHaveTextContent('estimate withheld for 1 finding');
    expect(amount).toHaveTextContent('estimate unavailable for 1 finding');
    expect(amount).toHaveAttribute('data-cost-state', 'partial');
  });

  it('suppresses a stale positive when every estimate is withheld', () => {
    render(<CostHotspotStats repos={[{
      repository: 'acme/withheld', total_cost: 9999, cost_withheld_count: 2, cost_unknown_count: 0,
      finding_count: 2, critical_count: 1, high_count: 0,
    }]} />);
    expect(screen.getByText(/estimate withheld/i)).toHaveAttribute('data-cost-state', 'unavailable');
    expect(screen.queryByText(/\$9,999/)).not.toBeInTheDocument();
  });

  it.each([
    ['all unknown', { cost_withheld_count: 0, cost_unknown_count: 2 }],
    ['missing markers', {}],
  ])('fails %s coverage closed without a dollar claim', (_label, markers) => {
    render(<CostHotspotStats repos={[{
      repository: 'acme/unknown', total_cost: 8800, finding_count: 2,
      critical_count: 0, high_count: 1, ...markers,
    }]} />);
    expect(screen.getByText(/estimate unavailable/i)).toHaveAttribute('data-cost-state', 'unavailable');
    expect(screen.queryByText(/\$8,800/)).not.toBeInTheDocument();
  });
});
