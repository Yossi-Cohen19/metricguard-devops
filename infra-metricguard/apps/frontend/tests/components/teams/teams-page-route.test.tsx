import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render, screen } from '@testing-library/react';
import { TeamsHeader } from '@/components/dashboard/teams/teams-header';

vi.mock('@/components/dashboard/teams/period-selector.client', () => ({
  PeriodSelector: () => <span>Period selector</span>,
}));

const PAGE = resolve(__dirname, '../../../src/app/(dashboard)/teams/page.tsx');

describe('app/(dashboard)/teams/page.tsx contract', () => {
  const src = readFileSync(PAGE, 'utf8');

  it('stays an RSC (no "use client" directive at file top)', () => {
    expect(src.split('\n')[0]).not.toMatch(/use client/);
  });

  it('exports only valid Next route runtime values', () => {
    expect(src).not.toMatch(/export\s+(?:async\s+)?function\s+(?:loadResolved|TeamsHeader)\b/);
    expect(src).not.toMatch(/export\s+(?:const|let|var)\s+(?:loadResolved|TeamsHeader)\b/);
  });

  it('imports and renders the new TeamsShell (client) + WallOfFame (RSC)', () => {
    expect(src).toMatch(/TeamsShell/);
    expect(src).toMatch(/WallOfFame/);
  });

  it('reads the period URL searchParam and forwards it to data load', () => {
    expect(src).toMatch(/searchParams/);
    expect(src).toMatch(/parsePeriod/);
  });

  it('uses the shared monetary coverage and podium selection for totals, trends, and sharing', () => {
    expect(src).toMatch(/aggregateTeamCostCoverage/);
    expect(src).toMatch(/selectTeamLeaderboard/);
    expect(src).toMatch(/canShareMonetarySnapshot/);
  });

  it('renders known-subtotal ranking copy only for incomplete current coverage', () => {
    const { rerender } = render(
      <TeamsHeader period="30d" rankingUsesKnownSubtotal />,
    );
    expect(
      screen.getByText((_, element) =>
        element?.tagName === 'P' &&
        element.textContent ===
          'FinOps debt by team, ranked by known estimated monthly waste subtotal. Period: 30d.'),
    ).toBeInTheDocument();

    rerender(
      <TeamsHeader
        period="30d"
        shareContext={{
          period: 'month',
          canvaUnavailableReason: 'Prior monetary coverage is incomplete.',
        }}
      />,
    );
    expect(
      screen.getByText((_, element) =>
        element?.tagName === 'P' &&
        element.textContent ===
          'FinOps debt by team, ranked by estimated monthly waste. Period: 30d.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/ranked by known estimated/i)).toBeNull();
  });

  it('does not import the old TeamLeaderboardChart (demoted/removed per spec §5.1)', () => {
    expect(src).not.toMatch(/TeamLeaderboardChart/);
  });
});
