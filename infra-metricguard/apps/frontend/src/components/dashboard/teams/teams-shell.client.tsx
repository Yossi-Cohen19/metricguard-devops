"use client";

import * as React from "react";
import { PodiumHero } from "./podium-hero.client";
import { TeamsTable } from "./teams-table.client";
import { TeamDetailDrawer } from "./team-detail-drawer.client";
import type { FindingSummary, OwnerTrendPoint, TeamSummary } from "@/lib/api";
import { fetchFindingsList } from "@/lib/api";
import { selectTeamLeaderboard } from "@/lib/teams/monetary";

export interface TeamsShellProps {
  teams: TeamSummary[];
  previousTeams: TeamSummary[] | undefined;
  licenseKey: string;
  /**
   * Plan 4 Phase 2 Task 8.7 — per-owner 4-week trend, fetched in the RSC
   * page.tsx and passed through here to PodiumHero. Optional so existing
   * callers continue to render without the strip.
   */
  trendByOwner?: Record<string, OwnerTrendPoint[]>;
}

export function TeamsShell({ teams, previousTeams, licenseKey, trendByOwner }: TeamsShellProps) {
  const [selected, setSelected] = React.useState<TeamSummary | null>(null);
  const [findings, setFindings] = React.useState<FindingSummary[]>([]);
  const [loadingFindings, setLoadingFindings] = React.useState(false);
  const leaderboard = React.useMemo(() => selectTeamLeaderboard(teams), [teams]);

  React.useEffect(() => {
    if (!selected) {
      setFindings([]);
      return;
    }
    let cancelled = false;
    setLoadingFindings(true);
    fetchFindingsList(licenseKey, { owner: selected.name, sort: "cost", limit: 5 })
      .then((rows) => {
        if (!cancelled) setFindings(rows);
      })
      .catch(() => {
        if (!cancelled) setFindings([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingFindings(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selected, licenseKey]);

  return (
    <>
      <PodiumHero
        teams={leaderboard.podiumTeams}
        rankingUsesKnownSubtotals={leaderboard.rankingUsesKnownSubtotals}
        trendByOwner={trendByOwner}
      />
      {/* SPEC 5.1: Ranks 4-10 demoted bar — see decision in
          src/app/(dashboard)/teams/page.tsx top-of-file comment. */}
      <TeamsTable
        teams={leaderboard.tableTeams}
        rankByName={leaderboard.rankByName}
        rankingUsesKnownSubtotals={leaderboard.rankingUsesKnownSubtotals}
        previousTeams={previousTeams}
        onRowClick={setSelected}
      />
      <TeamDetailDrawer
        team={selected}
        findings={findings}
        loading={loadingFindings}
        onOpenChange={(open) => {
          if (!open) setSelected(null);
        }}
      />
    </>
  );
}
