"use client";

import * as React from "react";
import { m, useReducedMotion } from "motion/react";
import { AlertTriangle, Crown, Medal, Award, type LucideIcon } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { DURATION, EASE, SPRING } from "@/lib/motion";
import { useCountUp } from "@/lib/motion/use-count-up";
import { cn } from "@/lib/utils";
import type { OwnerTrendPoint, TeamSummary } from "@/lib/api";
import { formatUsd } from "@/lib/format/usd";
import { PodiumSparkline } from "./podium-sparkline.client";

// Spec 2 §5 — Teams page cinematic moment. Gold/silver/bronze for ranks 1-3.
// The page's ONE motion spend: a single mg-danger underline sweep on rank #1,
// runs once per page load (not on re-renders). prefers-reduced-motion collapses
// to a static rule. The Overview-only glow token is forbidden here (enforced by
// the structural test next to this file and the global CI grep gate).

export interface PodiumHeroProps {
  teams: TeamSummary[];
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

const ICONS = [Crown, Medal, Award] as const;
const BORDERS = ["border-amber-400/70", "border-zinc-300/60", "border-orange-700/60"] as const;
const ACCENT_TEXTS = ["text-amber-400", "text-zinc-300", "text-orange-500"] as const;
// Sparkline accent matches the medal color above. Bronze drops to 700 so the
// line is visible on the card background; the medal icon variant keeps 500 for
// glyph weight reasons.
const SPARK_ACCENTS = ["text-amber-400", "text-zinc-300", "text-orange-700"] as const;
const LABELS = ["#1 Gold", "#2 Silver", "#3 Bronze"] as const;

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
}

// Inner component so the per-card `useCountUp` call sits at the top level
// of its own component — keeps React rules-of-hooks happy even though the
// parent renders 1-3 cards via .map(). Plan 4 Phase 2 Task 8.6.
function PodiumCard({ team, rank, index, icon: Icon, border, accentText, sparkAccent, label, reduce, trendPoints }: PodiumCardProps) {
  const display = useCountUp(team.estimated_cost, { durationMs: 320 });
  return (
    <m.div
      data-testid={`podium-rank-${rank}`}
      initial={reduce ? false : { opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={
        reduce
          ? { duration: 0.00001 }
          : { ...SPRING.soft, delay: index * 0.04 }
      }
      className="relative"
    >
      <Card className={cn("border-2 bg-card/80 backdrop-blur", border)}>
        <CardContent className="pt-6">
          <div className="flex items-center justify-between">
            <span className={cn("inline-flex items-center gap-2 text-xs font-mono uppercase tracking-wider", accentText)}>
              <Icon aria-hidden="true" className="h-4 w-4" />
              {label}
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
          <p className="mt-4 text-3xl font-bold tabular-nums">
            {/* Audit batch rank=16 — locale-locked en-US formatter so
                SSR and client-hydration render the same thousands
                separator regardless of the user's browser locale.
                Plan 4 Phase 2 Task 8.6 — `display` rolls from $0 to
                team.estimated_cost via useCountUp (320ms EASE.outQuart);
                tabular-nums above keeps glyph widths fixed during the
                roll so the layout never reflows. */}
            {formatUsd(display)}
            <span className="ml-1 text-sm font-normal text-muted-foreground">/mo</span>
          </p>
          {/* Plan 4 Phase 2 Task 8.7 — 4-week cost trend strip; accent matches
              the medal color above so the rank-1 amber, rank-2 silver, and
              rank-3 bronze visually thread top→bottom. NO recharts (see
              podium-sparkline.client.tsx top comment). */}
          {trendPoints && trendPoints.length > 0 ? (
            <div className="mt-3 flex items-center gap-2">
              <PodiumSparkline
                points={trendPoints}
                className={cn(sparkAccent)}
                ariaLabel={`${team.display_name} cost trend over the last ${trendPoints.length} weeks`}
              />
              <span className="text-[10px] font-mono uppercase tracking-wider text-muted-foreground">
                {trendPoints.length}w trend
              </span>
            </div>
          ) : null}
          {rank === 1 ? (
            <p className="mt-2 text-xs text-muted-foreground">Owns the most waste this period.</p>
          ) : null}
        </CardContent>
        {rank === 1 ? (
          <m.div
            data-testid="podium-rank-1-sweep"
            aria-hidden="true"
            className="absolute bottom-0 left-0 h-[2px] bg-mg-danger"
            initial={reduce ? { width: "100%" } : { width: 0 }}
            animate={{ width: "100%" }}
            transition={reduce ? { duration: 0.00001 } : { duration: DURATION.slowest, ease: EASE.outQuart, delay: 0.16 }}
          />
        ) : null}
      </Card>
    </m.div>
  );
}

export function PodiumHero({ teams, trendByOwner, className }: PodiumHeroProps) {
  const reduce = useReducedMotion() ?? false;
  const top3 = React.useMemo(
    () => [...teams].filter((t) => t.estimated_cost > 0).sort((a, b) => b.estimated_cost - a.estimated_cost).slice(0, 3),
    [teams],
  );
  if (top3.length === 0) return null;

  return (
    <section data-testid="podium-hero" aria-label="Top three teams by monthly waste" className={cn("grid gap-4 sm:grid-cols-2 lg:grid-cols-3", className)}>
      {top3.map((team, i) => (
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
        />
      ))}
    </section>
  );
}
