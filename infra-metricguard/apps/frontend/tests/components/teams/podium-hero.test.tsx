import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { PodiumHero } from '@/components/dashboard/teams/podium-hero.client';
import type { TeamSummary } from '@/lib/api';

const teams: TeamSummary[] = [
  { name: 'team-payments', display_name: 'Payments', total_findings: 12, critical_count: 4, high_count: 6, estimated_cost: 5200, top_repository: 'orders-api' },
  { name: 'team-data', display_name: 'Data Platform', total_findings: 8, critical_count: 2, high_count: 3, estimated_cost: 3400, top_repository: 'pipelines' },
  { name: 'team-growth', display_name: 'Growth', total_findings: 5, critical_count: 0, high_count: 2, estimated_cost: 1100, top_repository: 'experiments' },
  { name: 'team-infra', display_name: 'Infra', total_findings: 3, critical_count: 0, high_count: 1, estimated_cost: 700, top_repository: 'k8s-base' },
];

describe('<PodiumHero />', () => {
  it('renders ranks 1, 2, 3 from teams sorted by cost desc', () => {
    render(<PodiumHero teams={teams} />);
    const podium = screen.getByTestId('podium-hero');
    const ranks = within(podium).getAllByTestId(/^podium-rank-\d+$/);
    expect(ranks).toHaveLength(3);
    expect(ranks[0]).toHaveAttribute('data-testid', 'podium-rank-1');
    expect(within(ranks[0]).getByText('Payments')).toBeInTheDocument();
    expect(within(ranks[0]).getByText(/\$5,200/)).toBeInTheDocument();
    expect(within(ranks[1]).getByText('Data Platform')).toBeInTheDocument();
    expect(within(ranks[2]).getByText('Growth')).toBeInTheDocument();
  });

  it('emits the cinematic --mg-danger underline ONLY on rank #1', () => {
    render(<PodiumHero teams={teams} />);
    const sweep1 = screen.queryByTestId('podium-rank-1-sweep');
    const sweep2 = screen.queryByTestId('podium-rank-2-sweep');
    const sweep3 = screen.queryByTestId('podium-rank-3-sweep');
    expect(sweep1).not.toBeNull();
    expect(sweep1!.className).toMatch(/bg-mg-danger/);
    expect(sweep2).toBeNull();
    expect(sweep3).toBeNull();
  });

  it('caption on rank #1 reads "Owns the most waste this period."', () => {
    render(<PodiumHero teams={teams} />);
    expect(screen.getByText('Owns the most waste this period.')).toBeInTheDocument();
  });

  it('renders only as many cards as the teams array provides (fewer than 3 ok)', () => {
    render(<PodiumHero teams={teams.slice(0, 2)} />);
    const ranks = screen.getAllByTestId(/^podium-rank-\d+$/);
    expect(ranks).toHaveLength(2);
  });

  it('renders nothing when teams array is empty', () => {
    const { container } = render(<PodiumHero teams={[]} />);
    expect(container.firstChild).toBeNull();
  });

  it('NEVER imports --mg-danger-glow (cinematic-D boundary, enforced by CI grep)', () => {
    // structural assertion via direct module read — fails fast if a designer
    // sneaks the glow token into this file during a follow-up.
    // The CI grep gate in Plan 1 Inc 1 Task 1.8 enforces this globally;
    // this is the page-level redundancy.
    const fs = require('node:fs') as typeof import('node:fs');
    const path = require('node:path') as typeof import('node:path');
    const src = fs.readFileSync(
      path.resolve(__dirname, '../../../src/components/dashboard/teams/podium-hero.client.tsx'),
      'utf8',
    );
    expect(src).not.toMatch(/--mg-danger-glow|bg-mg-danger-glow|shadow-mg-danger-glow/);
  });
});
