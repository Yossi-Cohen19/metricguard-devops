import type { TreemapRect } from '@/lib/treemap/layout';
import { costCoverageComplete, costCoverageText } from '@/lib/findings/cost-state';

export interface CostHotspotTooltipProps {
  active?: boolean;
  payload?: Array<{ payload?: TreemapRect }>;
}

const fmtUsd = (n: number) => `$${n.toLocaleString('en-US')}`;

export function CostHotspotTooltip({ active, payload }: CostHotspotTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const rect = payload[0]?.payload;
  if (!rect) return null;
  const complete = costCoverageComplete(rect.coverage);
  const costText = costCoverageText(`${fmtUsd(rect.totalCost)}/mo`, rect.coverage);
  const state = complete ? 'stated' : rect.coverage.knownCount > 0 ? 'partial' : 'unavailable';

  return (
    // rank=84: drop the orphan role='tooltip'. The CostHotspotTreemap
    // wrapper already carries aria-label + role=application + the
    // sr-only CostHotspotSrTable so AT users get the numbers without
    // this visual-only mouse-enrichment tooltip needing its own role.
    <div
      className="rounded-md border border-border bg-popover px-3 py-2 text-popover-foreground shadow-md text-xs"
      style={{ minWidth: 200 }}
    >
      <div className="font-semibold text-sm mb-1">{rect.repository}</div>
      <div className="tabular-nums font-mono text-foreground" data-cost-state={state}>
        {costText}
      </div>
      {rect.findingCount === 0 && complete ? (
        <div className="text-mg-ok mt-1">clean — no findings</div>
      ) : (
        <div className="mt-1 text-muted-foreground">
          {rect.findingCount} findings · <span className="text-mg-danger">{rect.criticalCount} critical</span> · <span className="text-mg-warn">{rect.highCount} high</span>
        </div>
      )}
    </div>
  );
}
