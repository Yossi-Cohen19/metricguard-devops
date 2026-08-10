import type { TreemapRect } from '@/lib/treemap/layout';
import { costCoverageComplete, costCoverageText } from '@/lib/findings/cost-state';

export interface CostHotspotNodeProps extends Pick<TreemapRect, 'repository' | 'totalCost' | 'findingCount' | 'criticalCount' | 'highCount' | 'densityBucket' | 'coverage'> {
  x: number;
  y: number;
  width: number;
  height: number;
  isFocused: boolean;
  /** D2 — rank-staggered entrance delay (ms) for the .mg-cell-reveal keyframe. */
  revealDelayMs?: number;
  onFocus: () => void;
  onActivate: () => void;
}

const fmtUsd = (n: number) => `$${n.toLocaleString('en-US')}`;

function densityFill(bucket: CostHotspotNodeProps['densityBucket']): string {
  if (bucket === 0) return 'hsl(var(--mg-density-clean))';
  return `hsl(var(--mg-density-${bucket}))`;
}

export function CostHotspotNode(props: CostHotspotNodeProps) {
  const { repository, totalCost, findingCount, criticalCount, highCount, densityBucket, coverage, x, y, width, height, isFocused, revealDelayMs = 0, onFocus, onActivate } = props;

  const isLarge = width >= 160 && height >= 80;
  const isMedium = !isLarge && width >= 90 && height >= 50;
  const isTiny = width < 60 || height < 30;

  const complete = costCoverageComplete(coverage);
  const costText = costCoverageText(fmtUsd(totalCost), coverage);
  const visibleCost = complete
    ? fmtUsd(totalCost)
    : coverage.knownCount > 0
      ? `${fmtUsd(totalCost)} known`
      : coverage.withheldCount > 0 && coverage.unknownCount === 0
        ? 'Estimate withheld'
        : 'Estimate unavailable';
  const gapText = [
    coverage.withheldCount > 0 ? `${coverage.withheldCount} withheld` : '',
    coverage.unknownCount > 0 ? `${coverage.unknownCount} unavailable` : '',
  ].filter(Boolean).join(' · ');
  const label = `${repository}, ${costText} per month, ${findingCount} findings (${criticalCount} critical, ${highCount} high)`;

  return (
    <g
      role="button"
      tabIndex={isFocused ? 0 : -1}
      aria-label={label}
      data-repository={repository}
      // D2 — rank-staggered scale+fade entrance. The keyframe carries its own
      // prefers-reduced-motion override in globals.css (→ static, fully visible).
      className="mg-cell-reveal"
      onFocus={onFocus}
      onClick={onActivate}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onActivate();
        }
      }}
      style={{ outline: 'none', cursor: 'pointer', animationDelay: `${revealDelayMs}ms` }}
    >
      <rect
        x={x}
        y={y}
        width={width}
        height={height}
        fill={densityFill(densityBucket)}
        stroke={isFocused ? 'hsl(var(--ring))' : 'hsl(var(--background))'}
        strokeWidth={isFocused ? 3 : 1}
        rx={4}
      />
      {!isTiny && (
        <text x={x + 8} y={y + 18} fontSize={12} fontWeight={600} fill="hsl(var(--foreground))" pointerEvents="none">
          {repository}
        </text>
      )}
      {(isLarge || isMedium) && (
        <text x={x + 8} y={y + 36} fontSize={isLarge ? 16 : 12} fontWeight={700} fill="hsl(var(--foreground))" pointerEvents="none">
          {visibleCost}
        </text>
      )}
      {isLarge && !complete && (
        <text x={x + 8} y={y + 54} fontSize={10} fill="hsl(var(--muted-foreground))" pointerEvents="none">
          {gapText}
        </text>
      )}
      {isLarge && (
        <text x={x + 8} y={y + (complete ? 54 : 70)} fontSize={11} fill="hsl(var(--muted-foreground))" pointerEvents="none">
          {findingCount} findings · {criticalCount} crit · {highCount} high
        </text>
      )}
    </g>
  );
}
