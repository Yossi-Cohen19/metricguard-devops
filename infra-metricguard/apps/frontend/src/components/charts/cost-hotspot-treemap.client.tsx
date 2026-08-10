'use client';

import { useCallback, useState } from 'react';
import { ResponsiveContainer, Tooltip, Treemap } from 'recharts';
import { useRouter } from 'next/navigation';
import type { TreemapRect } from '@/lib/treemap/layout';
import { CostHotspotNode } from '@/components/charts/cost-hotspot-node';
import { CostHotspotTooltip } from '@/components/charts/cost-hotspot-tooltip';
import { CostHotspotSrTable } from '@/components/charts/cost-hotspot-sr-table';
import {
  aggregateCostCoverage,
  costCoverageComplete,
  costCoverageText,
} from '@/lib/findings/cost-state';

export interface CostHotspotTreemapProps {
  rects: TreemapRect[];
  height?: number;
}

export function CostHotspotTreemap({ rects, height = 400 }: CostHotspotTreemapProps) {
  const router = useRouter();
  const [focusIndex, setFocusIndex] = useState(0);
  const drawnRects = rects.filter((rect) => rect.totalCost > 0 && rect.coverage.knownCount > 0);
  const zeroWeightRects = rects
    .filter((rect) => !drawnRects.includes(rect))
    .sort((a, b) => a.repository.localeCompare(b.repository));
  const portfolioCoverage = aggregateCostCoverage({
    knownTotal: rects.reduce((sum, rect) => sum + rect.totalCost, 0),
    knownCount: rects.reduce((sum, rect) => sum + rect.coverage.knownCount, 0),
    totalCount: rects.reduce((sum, rect) => sum + rect.coverage.totalCount, 0),
    withheldCount: rects.reduce((sum, rect) => sum + rect.coverage.withheldCount, 0),
    unknownCount: rects.reduce((sum, rect) => sum + rect.coverage.unknownCount, 0),
  });

  const activate = useCallback(
    (repo: string) => {
      router.push(`/findings?repository=${encodeURIComponent(repo)}`);
    },
    [router],
  );

  const moveFocus = useCallback(
    (delta: number) => {
      setFocusIndex((i) => {
        if (drawnRects.length === 0) return 0;
        const next = (i + delta + drawnRects.length) % drawnRects.length;
        return next;
      });
    },
    [drawnRects.length],
  );

  const onKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      switch (e.key) {
        case 'ArrowRight':
        case 'ArrowDown':
          e.preventDefault();
          moveFocus(1);
          break;
        case 'ArrowLeft':
        case 'ArrowUp':
          e.preventDefault();
          moveFocus(-1);
          break;
        case 'Home':
          e.preventDefault();
          setFocusIndex(0);
          break;
        case 'End':
          e.preventDefault();
          setFocusIndex(Math.max(0, drawnRects.length - 1));
          break;
      }
    },
    [moveFocus, drawnRects.length],
  );

  if (rects.length === 0) {
    return (
      <div className="flex h-[300px] flex-col items-center justify-center rounded-lg border border-dashed border-border/70 bg-background/35 px-6 text-center">
        <p className="text-sm font-medium text-foreground">No repository data is available to map.</p>
        <p className="mt-2 max-w-md text-xs leading-relaxed text-muted-foreground">
          Repository sizing appears once uploaded findings carry estimated monthly waste.
        </p>
      </div>
    );
  }

  // D2 — rank-ordered reveal: nodes fade/scale in by descending monthly cost
  // (largest first). Precompute each repository's rank so renderNode can stamp a
  // staggered animationDelay on the CSS .mg-cell-reveal keyframe. Capped at 5 so
  // a large repo set still finishes its entrance promptly.
  const rankByRepository = new Map<string, number>(
    [...drawnRects]
      .sort((a, b) => b.totalCost - a.totalCost)
      .map((r, i) => [r.repository, i] as const),
  );

  // Recharts v2.15.1 narrowly types `content` as ReactElement and
  // `isAnimationActive` as boolean. We disable the built-in Recharts cell tween
  // (false) and let the D2 .mg-cell-reveal CSS keyframe own the entrance — that
  // keyframe carries its own prefers-reduced-motion override (globals.css), so
  // reduced motion renders a static, fully-visible treemap. The content cast
  // preserves the render-function runtime behavior under the strict type.
  const renderNode = (node: TreemapRect & { x: number; y: number; width: number; height: number }) => {
    // Recharts invokes `content` for the synthetic root/container node as well,
    // which carries no repository/totalCost. Render nothing for it — the leaf
    // cells get their own content calls. Without this guard fmtUsd(totalCost)
    // dereferences undefined and crashes the whole treemap (caught via the
    // /preview/cost-hotspot e2e; the auth-gated page had no browser test).
    if (node.repository == null || node.totalCost == null) {
      return <g />;
    }
    const index = drawnRects.findIndex((r) => r.repository === node.repository);
    const rank = rankByRepository.get(node.repository) ?? 0;
    const revealDelayMs = Math.min(rank, 5) * 40;
    return (
      <CostHotspotNode
        key={node.repository}
        {...node}
        isFocused={index === focusIndex}
        revealDelayMs={revealDelayMs}
        onFocus={() => setFocusIndex(index)}
        onActivate={() => activate(node.repository)}
      />
    );
  };

  return (
    <div>
      {drawnRects.length > 0 ? (
        <div
          onKeyDown={onKeyDown}
          role="application"
          aria-label="Cost hotspot treemap. Arrow keys navigate, Enter opens, Home/End jump to first/last."
          aria-describedby="cost-hotspot-instructions"
        >
          <p id="cost-hotspot-instructions" className="text-xs text-muted-foreground">
            Arrow keys navigate · Enter opens · Home/End jump to first/last
          </p>
          <ResponsiveContainer width="100%" height={height}>
            <Treemap
              data={drawnRects}
              dataKey="totalCost"
              nameKey="repository"
              isAnimationActive={false}
              content={renderNode as unknown as React.ReactElement}
            >
              <Tooltip content={CostHotspotTooltip as unknown as React.ReactElement} />
            </Treemap>
          </ResponsiveContainer>
        </div>
      ) : (
        <div
          className="flex min-h-[220px] flex-col items-center justify-center rounded-lg border border-dashed border-border/70 bg-background/35 px-6 text-center"
          data-testid="cost-hotspot-zero-area-state"
        >
          <p className="text-sm font-medium text-foreground">
            {costCoverageComplete(portfolioCoverage)
              ? 'Stated repository cost: $0.'
              : portfolioCoverage.knownCount > 0
                ? 'No positive stated subtotal is available to draw.'
                : 'Repository cost map unavailable.'}
          </p>
          {!costCoverageComplete(portfolioCoverage) && (
            <p className="mt-2 max-w-xl text-xs leading-relaxed text-muted-foreground">
              {costCoverageText(
                `$${portfolioCoverage.knownTotal.toLocaleString('en-US')}`,
                portfolioCoverage,
              )}
            </p>
          )}
          <p className="mt-2 max-w-xl text-xs leading-relaxed text-muted-foreground">
            Treemap area uses stated positive subtotals only. Every repository remains listed below.
          </p>
        </div>
      )}
      {zeroWeightRects.length > 0 && (
        <section
          className="mt-4 rounded-lg border border-border/70 bg-background/35 p-4"
          aria-labelledby="cost-hotspot-zero-weight-heading"
          data-testid="cost-hotspot-zero-weight-repositories"
        >
          <h3 id="cost-hotspot-zero-weight-heading" className="text-sm font-medium text-foreground">
            Repositories without treemap area
          </h3>
          <p className="mt-1 text-xs text-muted-foreground">
            These repositories have no positive stated subtotal, so they are listed alphabetically without a cost rank.
          </p>
          <ul className="mt-3 grid gap-2 sm:grid-cols-2">
            {zeroWeightRects.map((rect) => (
              <li key={rect.repository}>
                <button
                  type="button"
                  className="flex w-full items-center justify-between gap-3 rounded-md border border-border/60 px-3 py-2 text-left text-xs hover:bg-muted/40"
                  onClick={() => activate(rect.repository)}
                >
                  <span className="font-medium text-foreground">{rect.repository}</span>
                  <span className="text-right text-muted-foreground">
                    {costCoverageText(`$${rect.totalCost.toLocaleString('en-US')}`, rect.coverage)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <CostHotspotSrTable rects={rects} />
    </div>
  );
}
