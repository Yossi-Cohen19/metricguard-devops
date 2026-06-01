"use client";

import * as React from "react";
import { PodiumHero } from "./podium-hero.client";
import { TeamsTable } from "./teams-table.client";
import { TeamDetailDrawer } from "./team-detail-drawer.client";
import type { FindingSummary, TeamSummary } from "@/lib/api";
import { fetchFindingsList } from "@/lib/api";

export interface TeamsShellProps {
  teams: TeamSummary[];
  previousTeams: TeamSummary[] | undefined;
  licenseKey: string;
}

export function TeamsShell({ teams, previousTeams, licenseKey }: TeamsShellProps) {
  const [selected, setSelected] = React.useState<TeamSummary | null>(null);
  const [findings, setFindings] = React.useState<FindingSummary[]>([]);
  const [loadingFindings, setLoadingFindings] = React.useState(false);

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
      <PodiumHero teams={teams} />
      <TeamsTable teams={teams} previousTeams={previousTeams} onRowClick={setSelected} />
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
