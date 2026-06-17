'use client';

import { useCallback, useState } from 'react';
import { ResponsiveContainer, Tooltip, Treemap } from 'recharts';
import { useRouter } from 'next/navigation';
import type { TreemapRect } from '@/lib/treemap/layout';
import { CostHotspotNode } from '@/components/charts/cost-hotspot-node';
import { CostHotspotTooltip } from '@/components/charts/cost-hotspot-tooltip';
import { CostHotspotSrTable } from '@/components/charts/cost-hotspot-sr-table';

export interface CostHotspotTreemapProps {
  rects: TreemapRect[];
  height?: number;
}

export function CostHotspotTreemap({ rects, height = 400 }: CostHotspotTreemapProps) {
  const router = useRouter();
  const [focusIndex, setFocusIndex] = useState(0);

  const activate = useCallback(
    (repo: string) => {
      router.push(`/findings?repository=${encodeURIComponent(repo)}`);
    },
    [router],
  );

  const moveFocus = useCallback(
    (delta: number) => {
      setFocusIndex((i) => {
        if (rects.length === 0) return 0;
        const next = (i + delta + rects.length) % rects.length;
        return next;
      });
    },
    [rects.length],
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
          setFocusIndex(Math.max(0, rects.length - 1));
          break;
      }
    },
    [moveFocus, rects.length],
  );

  if (rects.length === 0) {
    return (
      <div className="flex h-[300px] flex-col items-center justify-center rounded-lg border border-dashed border-border/70 bg-background/35 px-6 text-center">
        <p className="text-sm font-medium text-foreground">No repository cost exposure in current scans.</p>
        <p className="mt-2 max-w-md text-xs leading-relaxed text-muted-foreground">
          Repository sizing appears once uploaded findings carry estimated monthly waste.
        </p>
        <div className="mt-4 rounded-full border border-emerald-400/20 bg-emerald-400/5 px-3 py-1 font-mono text-[10px] uppercase tracking-wider text-emerald-200">
          Cost map quiet
        </div>
      </div>
    );
  }

  // D2 — rank-ordered reveal: nodes fade/scale in by descending monthly cost
  // (largest first). Precompute each repository's rank so renderNode can stamp a
  // staggered animationDelay on the CSS .mg-cell-reveal keyframe. Capped at 5 so
  // a large repo set still finishes its entrance promptly.
  const rankByRepository = new Map<string, number>(
    [...rects]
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
    const index = rects.findIndex((r) => r.repository === node.repository);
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
          data={rects}
          dataKey="totalCost"
          nameKey="repository"
          isAnimationActive={false}
          content={renderNode as unknown as React.ReactElement}
        >
          <Tooltip content={CostHotspotTooltip as unknown as React.ReactElement} />
        </Treemap>
      </ResponsiveContainer>
      <CostHotspotSrTable rects={rects} />
    </div>
  );
}
