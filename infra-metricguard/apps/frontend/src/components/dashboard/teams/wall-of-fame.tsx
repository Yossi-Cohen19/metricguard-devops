import { CheckCircle2, ShieldCheck } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { ResolvedTeam } from "@/lib/teams/resolved";
import { CostEstimateValue } from "@/components/findings/cost-estimate-value";
import {
  resolvedTeamCostCoverage,
} from "@/lib/teams/monetary";
import { costCoverageComplete } from "@/lib/findings/cost-state";

export interface WallOfFameProps {
  teams: ResolvedTeam[] | undefined;
}

export function WallOfFame({ teams }: WallOfFameProps) {
  const resolvedTeams = teams ?? [];
  const rankedByKnownSubtotal = [...resolvedTeams]
    .filter((team) => {
      const coverage = resolvedTeamCostCoverage(team);
      return coverage.knownCount > 0 && coverage.knownTotal > 0;
    })
    .sort(
      (a, b) =>
        resolvedTeamCostCoverage(b).knownTotal - resolvedTeamCostCoverage(a).knownTotal,
    );
  const rankByName = new Map(rankedByKnownSubtotal.map((team, index) => [team.name, index + 1]));
  const rankedNames = new Set(rankedByKnownSubtotal.map((team) => team.name));
  const rankingUsesKnownSubtotals = resolvedTeams.some(
    (team) => !costCoverageComplete(resolvedTeamCostCoverage(team)),
  );
  const ordered = [
    ...rankedByKnownSubtotal,
    ...resolvedTeams.filter((team) => !rankedNames.has(team.name)),
  ];
  return (
    <Card data-accent="ok" className="border-mg-ok/25 bg-card/80 shadow-sm">
      <CardHeader>
        <CardTitle className="text-base flex items-center gap-2">
          <ShieldCheck aria-hidden="true" className="h-4 w-4" />
          Resolved findings
          <span className="text-xs font-normal text-muted-foreground">(last 90 days)</span>
        </CardTitle>
        <p className="text-xs text-muted-foreground">
          Prior monthly estimates are not booked savings.
        </p>
      </CardHeader>
      <CardContent>
        {teams === undefined ? (
          <p className="text-sm text-muted-foreground">Resolved findings unavailable.</p>
        ) : teams.length === 0 ? (
          // Plan 4 Phase 2 Task 8.9 — teaching empty state. The card now
          // sources from /api/v1/findings/by-owner/resolved instead of the
          // deriveResolved() heuristic, which means an org with zero
          // resolved findings will see this branch on first load. Rather
          // than render a bare "no data" line, teach the card's purpose
          // (quarterly-review use case) AND show a sample placeholder row
          // so the visual rhythm of the populated state is communicated.
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              No resolved findings yet. This section ranks closed findings for the
              quarterly review deck without treating prior estimates as booked savings.
            </p>
            <div
              aria-hidden="true"
              className="rounded-md border border-dashed border-border/50 p-3 opacity-60"
            >
              <div className="text-[10px] uppercase tracking-wide text-muted-foreground mb-1">
                Sample (what your wall will look like)
              </div>
              <div className="flex items-center gap-2">
                <span className="font-mono text-xs text-mg-ok">#1</span>
                <span className="font-medium">Team Alpha</span>
                <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5 text-mg-ok" />
              </div>
              <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                8 findings closed · $4,200 prior monthly estimate · 3 days median time-to-fix
              </p>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
          {rankingUsesKnownSubtotals ? (
            <p className="text-xs text-muted-foreground">
              Monetary ranks use known prior-monthly subtotals because some resolved estimates are unavailable.
            </p>
          ) : null}
          <ol className="space-y-3">
            {ordered.map((t) => {
              const coverage = resolvedTeamCostCoverage(t);
              const rank = rankByName.get(t.name);
              const complete = costCoverageComplete(coverage);
              return (
              <li key={t.name} className="flex items-center justify-between border-b border-border/40 pb-2 last:border-0 last:pb-0">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs text-mg-ok">{rank ? `#${rank}` : "—"}</span>
                    <span className="font-medium">{t.display_name}</span>
                    <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5 text-mg-ok" />
                  </div>
                  <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                    {complete ? (
                      <>
                        {t.findings_closed} findings closed · ${coverage.knownTotal.toLocaleString()} prior monthly estimate · {t.median_days_to_fix} days median time-to-fix
                      </>
                    ) : (
                      <>
                        {t.findings_closed} findings closed · prior monthly estimate:{" "}
                        <CostEstimateValue
                          formattedKnownValue={`$${coverage.knownTotal.toLocaleString("en-US")}`}
                          coverage={coverage}
                        />{" "}
                        · {t.median_days_to_fix} days median time-to-fix
                      </>
                    )}
                  </p>
                </div>
              </li>
              );
            })}
          </ol>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
