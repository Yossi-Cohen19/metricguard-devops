// RSC — pure layout, no client hooks. DeltaChip is a client island and renders
// itself; the strip just stitches values together.
import { Users, AlertTriangle, DollarSign, CheckCircle2 } from "lucide-react";
import { KPI } from "@/components/ui/kpi";
import { DeltaChip } from "@/components/shared/delta-chip";
import type { TeamSummary } from "@/lib/api";

export interface TeamsKpiStripProps {
  teams: TeamSummary[];
  /**
   * Snapshot of the same teams from the previous period (e.g. previous week
   * when period=week). When undefined, delta chips are omitted entirely —
   * matches the page state before any period is selected.
   */
  previousTeams: TeamSummary[] | undefined;
}

function sumCost(ts: TeamSummary[]): number {
  return ts.reduce((s, t) => s + t.estimated_cost, 0);
}
function sumFindings(ts: TeamSummary[]): number {
  return ts.reduce((s, t) => s + t.total_findings, 0);
}
function countClean(ts: TeamSummary[]): number {
  return ts.filter((t) => t.estimated_cost === 0).length;
}

export function TeamsKpiStrip({ teams, previousTeams }: TeamsKpiStripProps) {
  const totalCost = sumCost(teams);
  const totalFindings = sumFindings(teams);
  const cleanTeams = countClean(teams);
  const prevCost = previousTeams ? sumCost(previousTeams) : 0;
  const prevFindings = previousTeams ? sumFindings(previousTeams) : 0;
  const prevClean = previousTeams ? countClean(previousTeams) : 0;
  const prevTeamsCount = previousTeams ? previousTeams.length : 0;

  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <KPI
        title="Total Team Debt"
        value={`$${totalCost.toLocaleString()}/mo`}
        icon={DollarSign}
        variant="danger"
        footer={previousTeams ? <DeltaChip current={totalCost} previous={prevCost} kind="currency" /> : null}
      />
      <KPI
        title="Teams Tracked"
        value={teams.length}
        icon={Users}
        footer={previousTeams ? <DeltaChip current={teams.length} previous={prevTeamsCount} kind="count" /> : null}
      />
      <KPI
        title="Open Findings"
        value={totalFindings}
        icon={AlertTriangle}
        variant={totalFindings > 0 ? "warning" : "default"}
        footer={previousTeams ? <DeltaChip current={totalFindings} previous={prevFindings} kind="count" /> : null}
      />
      <KPI
        title="Clean Teams"
        value={cleanTeams}
        icon={CheckCircle2}
        variant="success"
        footer={previousTeams ? <DeltaChip current={cleanTeams} previous={prevClean} kind="count" /> : null}
      />
    </div>
  );
}
