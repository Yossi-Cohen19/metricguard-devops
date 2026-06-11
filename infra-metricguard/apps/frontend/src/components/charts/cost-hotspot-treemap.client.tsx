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

  // Recharts v2.15.1 narrowly types `content` as ReactElement and `isAnimationActive`
  // as boolean, but the runtime accepts a render function and the string "auto" for
  // animation (which honors prefers-reduced-motion per spec §6.4). The casts below
  // preserve runtime behavior while satisfying the strict type contract.
  const renderNode = (node: TreemapRect & { x: number; y: number; width: number; height: number }) => {
    const index = rects.findIndex((r) => r.repository === node.repository);
    return (
      <CostHotspotNode
        key={node.repository}
        {...node}
        isFocused={index === focusIndex}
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
          isAnimationActive={'auto' as unknown as boolean}
          content={renderNode as unknown as React.ReactElement}
        >
          <Tooltip content={CostHotspotTooltip as unknown as React.ReactElement} />
        </Treemap>
      </ResponsiveContainer>
      <CostHotspotSrTable rects={rects} />
    </div>
  );
}
