import Link from 'next/link';
import { Card } from '@/components/ui/card';
import { Clock, ArrowRight } from 'lucide-react';

// Plan 4 Phase 3 Inc 13 Task 13.10 — empty-state density parity widget for
// /findings. Renders 4 skeleton scan rows + a "Run your first scan" CTA
// so the empty page has comparable above-the-fold density with /overview
// and /teams (Spec §5.6 — "Same card geometry — no layout shift later").
//
// Pure RSC — no client state, no `'use client'`.

export interface RecentScansTimelineProps {
  /**
   * Scan list. When empty, the widget renders 4 placeholder skeleton rows
   * + CTA. When populated, callers should render the real timeline
   * separately — this widget is the empty-state companion only.
   */
  scans?: ReadonlyArray<{ id: string; createdAt: string; label?: string }>;
}

export function RecentScansTimeline({ scans = [] }: RecentScansTimelineProps) {
  if (scans.length > 0) {
    // Populated branch is rendered by callers — this widget is the
    // empty-state shaped companion. Render nothing when not empty to
    // avoid the false-duplicate-data CLS surface.
    return null;
  }
  return (
    <Card
      data-testid="empty-state-supporting-widget"
      className="p-4"
      aria-label="Recent scans (empty)"
    >
      <div className="mb-3 flex items-center gap-2">
        <Clock aria-hidden="true" className="h-4 w-4 text-muted-foreground" />
        <h3 className="text-sm font-semibold">Recent scans</h3>
      </div>
      <div className="space-y-2">
        {[0, 1, 2, 3].map((i) => (
          <div
            key={i}
            data-testid="scan-skeleton-row"
            aria-hidden="true"
            className="flex items-center gap-3 rounded-md border border-dashed border-border/60 bg-muted/20 px-3 py-2"
          >
            <div className="h-2 w-2 rounded-full bg-muted-foreground/30" />
            <div className="h-3 w-32 rounded bg-muted-foreground/20" />
            <div className="ml-auto h-3 w-16 rounded bg-muted-foreground/15 font-mono" />
          </div>
        ))}
      </div>
      <Link
        href="/docs/cli#how-to-scan"
        className="mt-3 inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline"
      >
        Run your first scan
        <ArrowRight aria-hidden="true" className="h-3 w-3" />
      </Link>
    </Card>
  );
}
