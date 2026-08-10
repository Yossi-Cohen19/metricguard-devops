import { Users } from "lucide-react";
import { PageHeader } from "@/components/dashboard/page-header";
import { PageHeaderKebab } from "@/components/dashboard/teams/page-header-kebab.client";
import { PeriodSelector } from "@/components/dashboard/teams/period-selector.client";
import type { Period } from "@/lib/teams/period";

export interface TeamsHeaderProps {
  period: string;
  rankingUsesKnownSubtotal?: boolean;
  /** Aggregate context is present only for the populated page branch. */
  shareContext?: {
    period: Period;
    aggregateContext?: { totalCost: number; teamsCount: number; weekOverWeekDelta: number };
    canvaUnavailableReason?: string;
  };
}

export function TeamsHeader({
  period,
  rankingUsesKnownSubtotal = false,
  shareContext,
}: TeamsHeaderProps) {
  const actions = shareContext ? (
    <>
      <PeriodSelector />
      <PageHeaderKebab
        period={shareContext.period}
        aggregateContext={shareContext.aggregateContext}
        canvaUnavailableReason={shareContext.canvaUnavailableReason}
      />
    </>
  ) : (
    <PeriodSelector />
  );

  return (
    <PageHeader
      eyebrow="FINOPS · TEAMS"
      title="CODEOWNERS Leaderboard"
      icon={Users}
      subtitle={
        <>
          {rankingUsesKnownSubtotal
            ? "FinOps debt by team, ranked by known estimated monthly waste subtotal. Period: "
            : "FinOps debt by team, ranked by estimated monthly waste. Period: "}
          <span className="font-mono">{period}</span>.
        </>
      }
      actions={actions}
    />
  );
}
