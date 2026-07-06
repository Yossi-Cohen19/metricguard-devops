"use client";

import * as React from "react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { DeltaChip } from "@/components/shared/delta-chip";
import type { TeamSummary } from "@/lib/api";
import { cn } from "@/lib/utils";

export interface TeamsTableProps {
  teams: TeamSummary[];
  previousTeams: TeamSummary[] | undefined;
  onRowClick: (team: TeamSummary) => void;
}

export function TeamsTable({ teams, previousTeams, onRowClick }: TeamsTableProps) {
  // Top 3 live in <PodiumHero />. Caller passes teams pre-sorted by cost desc;
  // we render ranks 4-N from the tail. Clean teams (cost === 0) that fall into
  // the tail render at the bottom muted to preserve visibility without
  // competing with the debt ranking.
  const tail = React.useMemo(() => teams.slice(3), [teams]);
  const rankedTail = React.useMemo(
    () => tail.filter((t) => t.estimated_cost > 0),
    [tail],
  );
  const cleanTail = React.useMemo(
    () => tail.filter((t) => t.estimated_cost === 0),
    [tail],
  );
  const prevByName = React.useMemo(() => {
    const m = new Map<string, TeamSummary>();
    (previousTeams ?? []).forEach((t) => m.set(t.name, t));
    return m;
  }, [previousTeams]);

  if (tail.length === 0) {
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
          <TableHead className="w-12 text-xs">Rank</TableHead>
          <TableHead className="text-xs">Team</TableHead>
          <TableHead className="text-right text-xs">Estimated /mo</TableHead>
          <TableHead className="text-right text-xs">Δ vs Previous</TableHead>
          <TableHead className="text-right text-xs">Findings</TableHead>
          <TableHead className="text-right text-xs">Critical</TableHead>
          <TableHead className="text-xs">Top Repo</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rankedTail.map((team, idx) => {
          const rank = idx + 4;
          const prev = prevByName.get(team.name);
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
              className="cursor-pointer hover:bg-accent/40 focus-visible:bg-accent/40 focus-visible:outline-none"
            >
              <TableCell className="font-mono text-xs text-muted-foreground">#{rank}</TableCell>
              <TableCell>
                <div className="font-medium">{team.display_name}</div>
                <div className="text-xs text-muted-foreground font-mono">{team.name}</div>
              </TableCell>
              <TableCell className="text-right font-semibold tabular-nums">
                ${team.estimated_cost.toLocaleString()}
                <span className="ml-0.5 text-[10px] text-muted-foreground">/mo</span>
              </TableCell>
              <TableCell className="text-right">
                {previousTeams ? (
                  <DeltaChip
                    current={team.estimated_cost}
                    previous={prev?.estimated_cost ?? 0}
                    kind="currency"
                  />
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
        {cleanTail.map((team) => (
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
              "cursor-pointer bg-muted/10 hover:bg-accent/40 focus-visible:bg-accent/40 focus-visible:outline-none",
            )}
          >
            <TableCell className="text-xs font-medium text-foreground">✓</TableCell>
            <TableCell>
              <div className="font-medium">{team.display_name}</div>
              <div className="text-xs text-muted-foreground font-mono">{team.name}</div>
            </TableCell>
            <TableCell className="text-right text-xs font-medium text-foreground">Clean</TableCell>
            <TableCell className="text-right text-xs text-muted-foreground">—</TableCell>
            <TableCell className="text-right tabular-nums">{team.total_findings}</TableCell>
            <TableCell className="text-right tabular-nums text-muted-foreground">0</TableCell>
            <TableCell className="font-mono text-xs text-muted-foreground">{team.top_repository}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
