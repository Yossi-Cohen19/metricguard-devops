"use client";

import * as React from "react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { DeltaChip } from "@/components/shared/delta-chip";
import type { TeamSummary } from "@/lib/api";
import { CostEstimateValue } from "@/components/findings/cost-estimate-value";
import {
  teamCostCoverage,
  teamIsClean,
} from "@/lib/teams/monetary";
import { costCoverageComplete } from "@/lib/findings/cost-state";
import { cn } from "@/lib/utils";
import { formatUsd } from "@/lib/format/usd";

export interface TeamsTableProps {
  teams: TeamSummary[];
  rankByName: ReadonlyMap<string, number>;
  rankingUsesKnownSubtotals: boolean;
  previousTeams: TeamSummary[] | undefined;
  onRowClick: (team: TeamSummary) => void;
}

export function TeamsTable({ teams, rankByName, rankingUsesKnownSubtotals, previousTeams, onRowClick }: TeamsTableProps) {
  // TeamsShell passes the exact complement of its shared podium selection.
  // Do not slice or independently classify the incoming list or the global
  // rank semantics here: a partial ranked team may live on the podium.
  const prevByName = React.useMemo(() => {
    const m = new Map<string, TeamSummary>();
    (previousTeams ?? []).forEach((t) => m.set(t.name, t));
    return m;
  }, [previousTeams]);

  if (teams.length === 0) {
    return (
      <p className="rounded-md border border-border bg-card px-4 py-3 text-sm text-muted-foreground">
        All ranked teams shown in the impact cards above.
      </p>
    );
  }

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="w-12 text-xs">
            {rankingUsesKnownSubtotals ? "Known-cost rank" : "Rank"}
          </TableHead>
          <TableHead className="text-xs">Team</TableHead>
          <TableHead className="text-right text-xs">Estimated /mo</TableHead>
          <TableHead className="text-right text-xs">Δ vs Previous</TableHead>
          <TableHead className="text-right text-xs">Findings</TableHead>
          <TableHead className="text-right text-xs">Critical</TableHead>
          <TableHead className="text-xs">Top Repo</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {teams.map((team) => {
          const rank = rankByName.get(team.name);
          const coverage = teamCostCoverage(team);
          const clean = teamIsClean(team);
          const prev = prevByName.get(team.name);
          const previousCoverage = prev ? teamCostCoverage(prev) : undefined;
          const canCompareCost =
            previousTeams !== undefined &&
            prev !== undefined &&
            costCoverageComplete(coverage) &&
            previousCoverage !== undefined &&
            costCoverageComplete(previousCoverage);
          return (
            <TableRow
              key={team.name}
              role="row"
              aria-label={team.display_name}
              tabIndex={0}
              onClick={() => onRowClick(team)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onRowClick(team);
                }
              }}
              className={cn(
                "cursor-pointer hover:bg-accent/40 focus-visible:bg-accent/40 focus-visible:outline-none",
                clean && "bg-muted/10",
              )}
            >
              <TableCell className={cn("font-mono text-xs", clean ? "font-medium text-foreground" : "text-muted-foreground")}>
                {rank !== undefined ? (
                  rankingUsesKnownSubtotals ? (
                    <span aria-label={`Known-cost rank #${rank}`}>
                      #{rank}<span className="ml-1 text-[10px]">known</span>
                    </span>
                  ) : (
                    `#${rank}`
                  )
                ) : clean ? "✓" : "—"}
              </TableCell>
              <TableCell>
                <div className="font-medium">{team.display_name}</div>
                <div className="text-xs text-muted-foreground font-mono">{team.name}</div>
              </TableCell>
              <TableCell className={cn("text-right tabular-nums", clean ? "text-xs font-medium" : "font-semibold")}>
                {clean ? (
                  "Clean"
                ) : costCoverageComplete(coverage) ? (
                  <>
                    {formatUsd(team.estimated_cost)}
                    <span className="ml-0.5 text-[10px] text-muted-foreground">/mo</span>
                  </>
                ) : (
                  <CostEstimateValue
                    formattedKnownValue={`${formatUsd(coverage.knownTotal)}/mo`}
                    coverage={coverage}
                    unavailableClassName="font-normal text-muted-foreground"
                  />
                )}
              </TableCell>
              <TableCell className="text-right">
                {canCompareCost ? (
                  <DeltaChip
                    current={coverage.knownTotal}
                    previous={previousCoverage.knownTotal}
                    kind="currency"
                  />
                ) : previousTeams !== undefined && prev === undefined ? (
                  <span className="text-xs italic text-muted-foreground/50">— no prior data</span>
                ) : previousTeams !== undefined ? (
                  <span className="text-xs text-muted-foreground">— cost coverage unavailable</span>
                ) : (
                  <span className="text-xs text-muted-foreground">—</span>
                )}
              </TableCell>
              <TableCell className="text-right tabular-nums">{team.total_findings}</TableCell>
              <TableCell className="text-right tabular-nums">
                {team.critical_count > 0 ? (
                  <Badge variant="destructive" className="px-1.5 py-0">{team.critical_count}</Badge>
                ) : (
                  <span className="text-muted-foreground">0</span>
                )}
              </TableCell>
              <TableCell className="font-mono text-xs text-muted-foreground">{team.top_repository}</TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
