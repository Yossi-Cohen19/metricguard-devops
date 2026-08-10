"use client";

/**
 * TeamDetailDrawer — Spec 2 §5.2(d).
 *
 * Right-side Sheet (SPRING.soft via the shadcn primitive) opened on a
 * TeamsTable row click. Surfaces the team's top 5 repositories
 * (frequency), top 5 rule_ids (frequency), and the top 3 findings
 * ranked by `estimated_monthly_cost`. Each finding row links to
 * `/findings/[id]`.
 *
 * Per Spec 2 §3.1 the SSA chip is a single source of truth, so this
 * drawer ALWAYS imports the real component from Plan 2 Inc 1
 * (`FindingRowSSAChip` — note the all-caps `SSA`). The chip self-gates
 * its render on `classification === 'TRUE_DANGER' && ssaSink` so the
 * call site simply forwards the three props; when the live response
 * has not been denormalized with `classification` + `ssa_sink` the
 * chip degrades gracefully and renders nothing.
 *
 * Loading uses the shared shadcn `Skeleton` primitive (already present
 * in the design system) with a stable `data-testid="drawer-skeleton"`
 * for test queries — no coupling to Inc 1's internal chip markup.
 */

import * as React from "react";
import Link from "next/link";
import { ExternalLink } from "lucide-react";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { FindingRowSSAChip } from "@/components/findings/finding-row-ssa-chip.client";
import type { FindingSummary, TeamSummary } from "@/lib/api";
import { CostEstimateValue } from "@/components/findings/cost-estimate-value";
import {
  costCoverage,
  costCoverageComplete,
  costIsStated,
} from "@/lib/findings/cost-state";
import { teamCostCoverage } from "@/lib/teams/monetary";

interface FindingWithEnrichment extends FindingSummary {
  classification?: string;
  ssa_sink?: string;
}

export interface TeamDetailDrawerProps {
  team: TeamSummary | null;
  findings: FindingWithEnrichment[];
  loading: boolean;
  onOpenChange: (open: boolean) => void;
}

function topN<T>(
  items: T[],
  key: (t: T) => string,
  n: number,
): { value: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const item of items) {
    const k = key(item);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([value, count]) => ({ value, count }));
}

function engineFromRuleId(ruleId: string): string {
  if (ruleId.startsWith("MG-GO-SSA")) return "go";
  if (ruleId.startsWith("MG-TS-SSA")) return "typescript";
  if (ruleId.startsWith("MG-CS-SSA")) return "csharp";
  if (ruleId.startsWith("MG-JAVA-SSA")) return "java";
  return "engine";
}

export function TeamDetailDrawer({
  team,
  findings,
  loading,
  onOpenChange,
}: TeamDetailDrawerProps) {
  if (!team) return null;
  const topRepos = topN(findings, (f) => f.repository, 5);
  const topRules = topN(findings, (f) => f.rule_id, 5);
  const aggregateCoverage = teamCostCoverage(team);
  const topThree = [...findings]
    .sort((a, b) => {
      const aStated = costIsStated(a);
      const bStated = costIsStated(b);
      if (aStated !== bStated) return bStated ? 1 : -1;
      return aStated
        ? b.estimated_monthly_cost - a.estimated_monthly_cost
        : a.id.localeCompare(b.id);
    })
    .slice(0, 3);

  return (
    <Sheet open={team !== null} onOpenChange={onOpenChange}>
      <SheetContent>
        <SheetHeader>
          <SheetTitle>{team.display_name}</SheetTitle>
          <SheetDescription className="font-mono text-xs">
            {costCoverageComplete(aggregateCoverage) ? (
              <>
                {team.name} · ${aggregateCoverage.knownTotal.toLocaleString()}/mo ·{" "}
                {team.total_findings} findings
              </>
            ) : (
              <>
                {team.name} ·{" "}
                <CostEstimateValue
                  formattedKnownValue={`$${aggregateCoverage.knownTotal.toLocaleString("en-US")}/mo`}
                  coverage={aggregateCoverage}
                  unavailableClassName="text-muted-foreground"
                />{" "}
                · {team.total_findings} findings
              </>
            )}
          </SheetDescription>
        </SheetHeader>

        {loading && findings.length === 0 ? (
          <div className="mt-6 space-y-3">
            {[0, 1, 2].map((i) => (
              <Skeleton
                key={i}
                data-testid="drawer-skeleton"
                className="h-16 w-full"
              />
            ))}
          </div>
        ) : (
          <div className="mt-6 space-y-6">
            <section>
              <h4 className="mb-2 font-mono text-xs uppercase tracking-wider text-muted-foreground">
                Top repos
              </h4>
              <ul className="space-y-1 text-sm">
                {topRepos.map((r) => (
                  <li key={r.value} className="flex justify-between gap-3">
                    <span className="font-mono">{r.value}</span>
                    <span className="tabular-nums text-muted-foreground">
                      {r.count}
                    </span>
                  </li>
                ))}
              </ul>
            </section>

            <section>
              <h4 className="mb-2 font-mono text-xs uppercase tracking-wider text-muted-foreground">
                Top rules
              </h4>
              <ul className="space-y-1 text-sm">
                {topRules.map((r) => (
                  <li key={r.value} className="flex justify-between gap-3">
                    <span className="font-mono">{r.value}</span>
                    <span className="tabular-nums text-muted-foreground">
                      {r.count}
                    </span>
                  </li>
                ))}
              </ul>
            </section>

            <section>
              <h4 className="mb-2 font-mono text-xs uppercase tracking-wider text-muted-foreground">
                Top 3 findings
              </h4>
              <ul className="space-y-2 text-sm">
                {topThree.map((f) => (
                  <li
                    key={f.id}
                    className="rounded-md border border-border bg-card/60 p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs">{f.rule_id}</span>
                      <FindingRowSSAChip
                        classification={f.classification}
                        ssaSink={f.ssa_sink}
                        engineName={engineFromRuleId(f.rule_id)}
                      />
                    </div>
                    <p className="mt-1 line-clamp-2 text-sm">{f.message}</p>
                    <div className="mt-2 flex items-center justify-between text-xs text-muted-foreground">
                      <span className="font-mono">
                        {f.repository}/{f.file_path}
                      </span>
                      <CostEstimateValue
                        formattedKnownValue={`$${f.estimated_monthly_cost.toLocaleString()}/mo`}
                        coverage={costCoverage(f)}
                        className="tabular-nums text-mg-danger"
                        unavailableClassName="text-muted-foreground"
                      />
                    </div>
                    <Link
                      href={`/findings/${f.id}`}
                      className="mt-2 inline-flex items-center gap-1 text-xs text-mg-info hover:underline"
                    >
                      Open full finding{" "}
                      <ExternalLink className="h-3 w-3" aria-hidden="true" />
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
