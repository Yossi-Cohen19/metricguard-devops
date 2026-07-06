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

  // Plan 4 Phase 2 Task 8.5 — previousTeams = [] means "the prior-period
  // request succeeded but returned no rows" (brand-new tenant, period before
  // first scan, prior snapshot pre-data). The DeltaChip's
  // current=0&previous=0 fallback renders "— no prior data"; force that
  // branch by zeroing the current side too. Without this, the chip would
  // show a misleading "↑ $X vs last period" computed against zero.
  const priorIsEmpty = previousTeams !== undefined && previousTeams.length === 0;
  const chipCurrent = (current: number) => (priorIsEmpty ? 0 : current);

  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <KPI
        title="Estimated Team Waste"
        value={`$${totalCost.toLocaleString()}/mo`}
        icon={DollarSign}
        variant="danger"
        subtext="Modeled monthly estimate"
        footer={previousTeams ? <DeltaChip current={chipCurrent(totalCost)} previous={prevCost} kind="currency" /> : null}
      />
      <KPI
        title="Teams Tracked"
        value={teams.length}
        icon={Users}
        subtext="CODEOWNERS queues"
        footer={previousTeams ? <DeltaChip current={chipCurrent(teams.length)} previous={prevTeamsCount} kind="count" /> : null}
      />
      <KPI
        title="Open Findings"
        value={totalFindings}
        icon={AlertTriangle}
        variant={totalFindings > 0 ? "warning" : "default"}
        subtext="Current scan set"
        footer={previousTeams ? <DeltaChip current={chipCurrent(totalFindings)} previous={prevFindings} kind="count" /> : null}
      />
      <KPI
        title="Clean Teams"
        value={cleanTeams}
        icon={CheckCircle2}
        variant="success"
        subtext="Zero modeled waste"
        footer={previousTeams ? <DeltaChip current={chipCurrent(cleanTeams)} previous={prevClean} kind="count" /> : null}
      />
    </div>
  );
}
