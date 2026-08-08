'use client';

import { useState } from 'react';
import { Share2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { CanvaShareDialog } from '@/components/canva/canva-share-dialog.client';
import { isCanvaEnabled } from '@/lib/feature-flags';
import type { FindingCardInput } from '@/lib/canva/design-builder';
import type { HeroFinding } from '@/components/hero/hero';

export interface HeroCanvaShareProps {
  finding: HeroFinding;
  totalFindings: number;
}

/**
 * Plan 4 Phase 2 Task 6.13 (GAP 9) — Share-to-Canva button in the hero
 * cost-panel. Replaces the previously-disabled placeholder
 * (aria-label "Share to Canva (coming in Increment 6)").
 *
 * The dialog receives the currently rendered authenticated finding data.
 */
function toFindingCardInput(
  finding: HeroFinding,
  totalFindings: number,
): FindingCardInput {
  return {
    ruleId: finding.ruleId,
    title: finding.file,
    monthlySavings: finding.monthlyCost,
    rank: 1,
    totalCount: totalFindings,
    snippet: finding.code,
    dangerousVar: finding.dangerVar,
  };
}

export function HeroCanvaShare({ finding, totalFindings }: HeroCanvaShareProps) {
  const [open, setOpen] = useState(false);
  // Plan 4 Phase 3 Inc 13 Task 13.12 — hide the disabled Canva Share2 button
  // until Canva ships. Gated by NEXT_PUBLIC_FEATURE_CANVA via isCanvaEnabled().
  // Previously this rendered an always-enabled button that crashed the
  // CanvaShareDialog when the upstream wasn't ready, so the toggle is a hard
  // render gate, not a disabled state.
  if (!isCanvaEnabled()) return null;
  const estimateUnavailable = finding.costWithheld !== false || !Number.isFinite(finding.monthlyCost);
  const cardInput = toFindingCardInput(finding, totalFindings);
  return (
    <>
      <Button
        variant="outline"
        size="icon"
        aria-label="Share to Canva"
        aria-disabled={estimateUnavailable}
        disabled={estimateUnavailable}
        title={estimateUnavailable ? "Share unavailable while the cost estimate is unavailable" : undefined}
        onClick={() => setOpen(true)}
        data-testid="hero-canva-share"
      >
        <Share2 className="h-4 w-4" />
      </Button>
      <CanvaShareDialog open={open} onOpenChange={setOpen} finding={cardInput} />
    </>
  );
}
