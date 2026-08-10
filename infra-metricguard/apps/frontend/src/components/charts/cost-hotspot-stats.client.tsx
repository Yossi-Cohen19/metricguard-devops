'use client';

import { useCountUp } from '@/lib/motion/use-count-up';
import type { RepositoryCost } from '@/lib/api';
import {
  aggregateCostCoverage,
  costCoverageComplete,
  costCoverageText,
  type CostCoverage,
} from '@/lib/findings/cost-state';
import { repositoryCostCoverage } from '@/app/(dashboard)/cost-hotspot/build-hotspot-rects';

// D2 — count-up stat cells above the cost-hotspot treemap. Three numeric
// summaries (monthly cost at risk, repositories analyzed, findings) each
// animate from 0 to target via useCountUp, which snaps to the target under
// prefers-reduced-motion (so the static final state is exact). `tabular-nums`
// keeps glyph widths fixed frame-to-frame.

export interface CostHotspotStatsProps {
  repos: RepositoryCost[];
}

interface StatCellProps {
  label: string;
  value: number;
  format?: (n: number) => string;
}

// Inner component so each useCountUp call sits at the top level of its own
// component — keeps rules-of-hooks happy while the parent renders three cells.
function StatCell({ label, value, format }: StatCellProps) {
  const animated = useCountUp(value);
  const display = format ? format(animated) : animated.toLocaleString('en-US');
  return (
    <div className="rounded-lg border border-border/70 bg-background/40 px-4 py-3">
      <p className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
        {label}
      </p>
      <p className="mt-1 text-2xl font-semibold tabular-nums tracking-tight text-foreground">
        {display}
      </p>
    </div>
  );
}

function CostStatCell({ coverage }: { coverage: CostCoverage }) {
  const animated = useCountUp(coverage.knownTotal);
  const display = costCoverageText(`$${animated.toLocaleString('en-US')}`, coverage);
  const state = costCoverageComplete(coverage)
    ? 'stated'
    : coverage.knownCount > 0
      ? 'partial'
      : 'unavailable';

  return (
    <div className="rounded-lg border border-border/70 bg-background/40 px-4 py-3">
      <p className="font-mono text-[10px] uppercase tracking-widest text-muted-foreground">
        Monthly cost at risk
      </p>
      <p
        className="mt-1 text-2xl font-semibold tabular-nums tracking-tight text-foreground"
        data-cost-state={state}
      >
        {display}
      </p>
    </div>
  );
}

export function CostHotspotStats({ repos }: CostHotspotStatsProps) {
  const repositoryCoverage = repos.map(repositoryCostCoverage);
  const coverage = aggregateCostCoverage({
    knownTotal: repositoryCoverage.reduce((sum, item) => sum + item.knownTotal, 0),
    knownCount: repositoryCoverage.reduce((sum, item) => sum + item.knownCount, 0),
    totalCount: repositoryCoverage.reduce((sum, item) => sum + item.totalCount, 0),
    withheldCount: repositoryCoverage.reduce((sum, item) => sum + item.withheldCount, 0),
    unknownCount: repositoryCoverage.reduce((sum, item) => sum + item.unknownCount, 0),
  });
  const count = repos.length;
  const findings = repos.reduce((sum, r) => sum + r.finding_count, 0);

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
      <CostStatCell coverage={coverage} />
      <StatCell label="Repositories analyzed" value={count} />
      <StatCell label="Findings" value={findings} />
    </div>
  );
}
