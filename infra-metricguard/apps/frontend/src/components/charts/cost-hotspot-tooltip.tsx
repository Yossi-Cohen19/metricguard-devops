import type { TreemapRect } from '@/lib/treemap/layout';

export interface CostHotspotTooltipProps {
  active?: boolean;
  payload?: Array<{ payload?: TreemapRect }>;
}

const fmtUsd = (n: number) => `$${n.toLocaleString('en-US')}`;

export function CostHotspotTooltip({ active, payload }: CostHotspotTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const rect = payload[0]?.payload;
  if (!rect) return null;

  return (
    <div
      role="tooltip"
      className="rounded-md border border-border bg-popover px-3 py-2 text-popover-foreground shadow-md text-xs"
      style={{ minWidth: 200 }}
    >
      <div className="font-semibold text-sm mb-1">{rect.repository}</div>
      <div className="tabular-nums font-mono text-foreground">{fmtUsd(rect.totalCost)}/mo</div>
      {rect.findingCount === 0 ? (
        <div className="text-mg-ok mt-1">clean — no findings</div>
      ) : (
        <div className="mt-1 text-muted-foreground">
          {rect.findingCount} findings · <span className="text-mg-danger">{rect.criticalCount} critical</span> · <span className="text-mg-warn">{rect.highCount} high</span>
        </div>
      )}
    </div>
  );
}
