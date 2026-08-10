"use client";

import * as React from "react";
import { m, useReducedMotion } from "motion/react";
import { Activity, AlertTriangle, Gauge, ShieldCheck, type LucideIcon } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { SPRING } from "@/lib/motion";
import { cn } from "@/lib/utils";
import type { OwnerTrendPoint, TeamSummary } from "@/lib/api";
import { formatUsd } from "@/lib/format/usd";
import { CostEstimateValue } from "@/components/findings/cost-estimate-value";
import {
  aggregateTrendCostCoverage,
  teamCostCoverage,
} from "@/lib/teams/monetary";
import { costCoverageComplete } from "@/lib/findings/cost-state";
import { PodiumSparkline } from "./podium-sparkline.client";

// Spec 2 §5 — Teams page cinematic moment for the top three owner queues.
// The page's ONE motion spend: a single mg-danger underline sweep on rank #1,
// runs once per page load (not on re-renders). prefers-reduced-motion collapses
// to a static rule. The Overview-only glow token is forbidden here (enforced by
// the structural test next to this file and the global CI grep gate).

export interface PodiumHeroProps {
  teams: TeamSummary[];
  rankingUsesKnownSubtotals: boolean;
  /**
   * Plan 4 Phase 2 Task 8.7 — optional per-owner 4-week cost trend, keyed by
   * TeamSummary.name. When provided, each rendered card adds an inline-SVG
   * PodiumSparkline beneath the $/mo. Omitted → backward-compatible silent
   * no-op (preserves the Task 8.6 layout for callers that haven't wired the
   * RSC fetch yet).
   */
  trendByOwner?: Record<string, OwnerTrendPoint[]>;
  className?: string;
}

const ICONS = [Gauge, Activity, ShieldCheck] as const;
const BORDERS = ["border-mg-danger/25", "border-mg-warn/25", "border-primary/25"] as const;
const ACCENT_TEXTS = ["text-mg-danger", "text-mg-warn", "text-primary"] as const;
const SPARK_ACCENTS = ["text-mg-danger", "text-mg-warn", "text-primary"] as const;
const LABELS = ["#1 Estimated Waste", "#2 Watch Queue", "#3 Focus Queue"] as const;

interface PodiumCardProps {
  team: TeamSummary;
  rank: 1 | 2 | 3;
  index: number;
  icon: LucideIcon;
  border: string;
  accentText: string;
  sparkAccent: string;
  label: string;
  reduce: boolean;
  trendPoints?: OwnerTrendPoint[];
  rankingIsKnownSubtotal: boolean;
}

// Inner component so the per-card `useCountUp` call sits at the top level
// of its own component — keeps React rules-of-hooks happy even though the
// parent renders 1-3 cards via .map(). Plan 4 Phase 2 Task 8.6.
function PodiumCard({ team, rank, index, icon: Icon, border, accentText, sparkAccent, label, reduce, trendPoints, rankingIsKnownSubtotal }: PodiumCardProps) {
  const coverage = teamCostCoverage(team);
  const complete = costCoverageComplete(coverage);
  const trendCoverage = trendPoints ? aggregateTrendCostCoverage(trendPoints) : undefined;
  const trendLabel = trendCoverage && !costCoverageComplete(trendCoverage)
    ? trendCoverage.knownCount > 0
      ? `${trendPoints?.length ?? 0}w known trend`
      : `${trendPoints?.length ?? 0}w trend unavailable`
    : `${trendPoints?.length ?? 0}w trend`;
  return (
    <m.div
      data-testid={`podium-rank-${rank}`}
      initial={false}
      animate={{ opacity: 1, y: 0 }}
      transition={
        reduce
          ? { duration: 0.00001 }
          : { ...SPRING.soft, delay: index * 0.04 }
      }
      className="group relative"
    >
      <Card
        className={cn(
          "relative overflow-hidden border bg-card/80 shadow-sm backdrop-blur transition-all duration-300",
          "hover:-translate-y-0.5 hover:border-border/80 hover:bg-card hover:shadow-md",
          border,
        )}
      >
        <CardContent className="relative z-10 pt-6">
          <div className="flex items-center justify-between">
            <span className={cn("inline-flex items-center gap-2 text-xs font-mono uppercase tracking-wider", accentText)}>
              <Icon aria-hidden="true" className="h-4 w-4" />
              {label}{rankingIsKnownSubtotal ? " · known subtotal" : ""}
            </span>
            {team.critical_count > 0 ? (
              <span className="inline-flex items-center gap-1 rounded border border-mg-danger/40 bg-mg-danger/10 px-1.5 py-0.5 text-[10px] font-medium text-mg-danger">
                <AlertTriangle aria-hidden="true" className="h-3 w-3" />
                {team.critical_count} critical
              </span>
            ) : null}
          </div>
          <h3 className="mt-3 text-xl font-semibold tracking-tight">{team.display_name}</h3>
          <p className="text-xs text-muted-foreground font-mono">{team.name}</p>
          <p className="mt-4 text-[10px] font-mono uppercase tracking-wider text-muted-foreground">
            Modeled monthly estimate{!complete ? " · known subtotal" : ""}
          </p>
          <p className="mt-1 text-4xl font-bold tracking-tight tabular-nums">
            {/* Locale-locked en-US formatter so SSR and client hydration render
                the same thousands separator regardless of browser locale.
                Financial rank cards must be truthful on first paint; entrance
                motion is visual-only and never gates the dollar amount. */}
            {complete ? (
              <>
                {formatUsd(team.estimated_cost)}
                <span className="ml-1 text-sm font-normal text-muted-foreground">/mo</span>
              </>
            ) : (
              <CostEstimateValue
                formattedKnownValue={`${formatUsd(coverage.knownTotal)}/mo`}
                coverage={coverage}
                unavailableClassName="text-muted-foreground"
              />
            )}
          </p>
          {/* Plan 4 Phase 2 Task 8.7 — 4-week cost trend strip; accent matches
              the medal color above so the rank-1 amber, rank-2 silver, and
              rank-3 bronze visually thread top→bottom. NO recharts (see
              podium-sparkline.client.tsx top comment). */}
          {trendPoints && trendPoints.length > 0 ? (
            <div className="mt-4 flex translate-y-1 items-center gap-2 opacity-0 transition-all duration-300 group-hover:translate-y-0 group-hover:opacity-100 group-focus-within:translate-y-0 group-focus-within:opacity-100">
              <PodiumSparkline
                points={trendPoints}
                className={cn(sparkAccent)}
                ariaLabel={`${team.display_name} cost trend over the last ${trendPoints.length} weeks`}
              />
              <span className="text-[10px] font-mono uppercase tracking-wider text-muted-foreground">
                {trendLabel}
              </span>
            </div>
          ) : null}
          {rank === 1 ? (
            <p className="mt-2 text-xs text-muted-foreground">
              {rankingIsKnownSubtotal
                ? "Highest known waste subtotal this period."
                : "Highest modeled waste this period."}
            </p>
          ) : null}
        </CardContent>
        {rank === 1 ? (
          <div
            data-testid="podium-rank-1-sweep"
            aria-hidden="true"
            className="podium-rank-1-sweep-line absolute bottom-0 left-0 h-[2px] bg-mg-danger"
          />
        ) : null}
      </Card>
    </m.div>
  );
}

export function PodiumHero({ teams, rankingUsesKnownSubtotals, trendByOwner, className }: PodiumHeroProps) {
  const reduce = useReducedMotion() ?? false;
  // TeamsShell owns the single leaderboard partition. This component renders
  // exactly the selected podium and never performs a second filter/slice.
  if (teams.length === 0) return null;

  return (
    <section
      data-testid="podium-hero"
      aria-label={rankingUsesKnownSubtotals ? "Top teams by known monthly waste subtotal" : "Top three teams by monthly waste"}
      className={cn("grid gap-4 sm:grid-cols-2 lg:grid-cols-3", className)}
    >
      {teams.map((team, i) => (
        <PodiumCard
          key={team.name}
          team={team}
          rank={(i + 1) as 1 | 2 | 3}
          index={i}
          icon={ICONS[i]}
          border={BORDERS[i]}
          accentText={ACCENT_TEXTS[i]}
          sparkAccent={SPARK_ACCENTS[i]}
          label={LABELS[i]}
          reduce={reduce}
          trendPoints={trendByOwner?.[team.name]}
          rankingIsKnownSubtotal={rankingUsesKnownSubtotals}
        />
      ))}
    </section>
  );
}
