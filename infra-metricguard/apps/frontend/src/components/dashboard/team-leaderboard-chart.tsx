"use client";

import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell } from "recharts";
import type { TeamSummary } from "@/lib/api";
import { CostEstimateValue } from "@/components/findings/cost-estimate-value";
import { formatUsd } from "@/lib/format/usd";
import {
  teamCostCoverage,
  teamHasMonetaryRank,
  teamIsClean,
} from "@/lib/teams/monetary";
import { costCoverageComplete } from "@/lib/findings/cost-state";

interface Props {
  teams: TeamSummary[];
}

const BAR_COLORS = ["#ef4444", "#f97316", "#eab308", "#3b82f6", "#22c55e", "#8b5cf6"];

export function TeamLeaderboardChart({ teams }: Props) {
  const data = teams
    .filter(teamHasMonetaryRank)
    .map((team) => {
      const coverage = teamCostCoverage(team);
      return {
        ...team,
        known_cost: coverage.knownTotal,
      };
    })
    .sort((a, b) => b.known_cost - a.known_cost)
    .slice(0, 10);
  const chartedNames = new Set(data.map((team) => team.name));
  const alternateRows = teams.filter((team) => !chartedNames.has(team.name));
  const allClean = teams.length > 0 && teams.every(teamIsClean);
  const rankingUsesKnownSubtotals = teams.some(
    (team) => !costCoverageComplete(teamCostCoverage(team)),
  );

  if (data.length === 0) {
    return (
      <div className="min-h-[250px] space-y-3 text-sm text-muted-foreground">
        <p>{allClean ? "All teams are clean — no open findings detected." : "Monetary ranking unavailable for these teams."}</p>
        {!allClean ? <TeamCostAlternateList teams={alternateRows} /> : null}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {rankingUsesKnownSubtotals ? (
        <p className="text-xs text-muted-foreground">
          Bars rank known monthly-cost subtotals where monetary coverage is incomplete.
        </p>
      ) : null}
      <ResponsiveContainer width="100%" height={Math.max(250, data.length * 50)}>
        <BarChart data={data} layout="vertical" margin={{ left: 20 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="hsl(230, 30%, 14%)" horizontal={false} />
          <XAxis
            type="number"
            stroke="hsl(217, 20%, 52%)"
            fontSize={11}
            tickLine={false}
            label={{
              value: rankingUsesKnownSubtotals
                ? "Known monthly-cost subtotal"
                : "Monthly waste",
              position: "insideBottom",
            }}
            tickFormatter={(v) =>
              `$${(v / 1000).toFixed(1)}k${rankingUsesKnownSubtotals ? " known" : ""}`
            }
          />
          <YAxis
            type="category"
            dataKey="display_name"
            stroke="hsl(217, 20%, 52%)"
            fontSize={12}
            tickLine={false}
            width={130}
          />
          <Tooltip
            contentStyle={{
              backgroundColor: "hsl(230, 60%, 7%)",
              border: "1px solid hsl(230, 30%, 14%)",
              borderRadius: "8px",
              fontSize: "12px",
              boxShadow: "0 8px 32px rgba(0,0,0,0.4)",
            }}
            formatter={(value) => [
              `${formatUsd(Number(value))}/mo${rankingUsesKnownSubtotals ? " known" : ""}`,
              rankingUsesKnownSubtotals ? "Known Monthly Waste Subtotal" : "Monthly Waste",
            ]}
          />
          <Bar dataKey="known_cost" radius={[0, 6, 6, 0]} barSize={28}>
            {data.map((team, i) => (
              <Cell
                key={team.name}
                fill={BAR_COLORS[i % BAR_COLORS.length]}
                fillOpacity={0.85}
              />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
      {alternateRows.length > 0 ? <TeamCostAlternateList teams={alternateRows} /> : null}
    </div>
  );
}

function TeamCostAlternateList({ teams }: { teams: TeamSummary[] }) {
  return (
    <div aria-label="Teams not displayed as bars" className="space-y-1 rounded-md border border-border p-3">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
        Teams not displayed as bars
      </p>
      <ul className="space-y-1 text-sm">
        {teams.map((team) => {
          const coverage = teamCostCoverage(team);
          return (
            <li key={team.name} className="flex justify-between gap-3">
              <span>{team.display_name}</span>
              {teamIsClean(team) ? (
                <span>Clean</span>
              ) : (
                <CostEstimateValue
                  formattedKnownValue={`${formatUsd(coverage.knownTotal)}/mo`}
                  coverage={coverage}
                  unavailableClassName="text-muted-foreground"
                />
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
