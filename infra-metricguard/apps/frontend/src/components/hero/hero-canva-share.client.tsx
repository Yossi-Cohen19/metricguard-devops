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
  demoMode: boolean;
}

/**
 * Plan 4 Phase 2 Task 6.13 (GAP 9) — Share-to-Canva button in the hero
 * cost-panel. Replaces the previously-disabled placeholder
 * (aria-label "Share to Canva (coming in Increment 6)").
 *
 * Demo-Mode contract: the `demoMode` flag is forwarded to the dialog via the
 * `FindingCardInput.demoMode` field. The downstream `buildShareCardPayload`
 * in `@/lib/canva/design-builder` adds a "Demo Data" watermark element to
 * any exported card when this flag is true, preserving the Plan 4 Phase 2
 * hard rule #4 (Demo-Mode anonymization on every shareable surface). The
 * upstream hero finding has already been scrubbed through `anonymizeHero`
 * in `_hero-data.tsx` when Demo Mode is on, so `finding.code` /
 * `finding.dangerVar` / `finding.file` are themselves Demo-Mode-safe.
 */
function toFindingCardInput(
  finding: HeroFinding,
  totalFindings: number,
  demoMode: boolean,
): FindingCardInput {
  return {
    ruleId: finding.ruleId,
    title: finding.file,
    monthlySavings: finding.monthlyCost,
    rank: 1,
    totalCount: totalFindings,
    snippet: finding.code,
    dangerousVar: finding.dangerVar,
    demoMode,
  };
}

export function HeroCanvaShare({ finding, totalFindings, demoMode }: HeroCanvaShareProps) {
  const [open, setOpen] = useState(false);
  // Plan 4 Phase 3 Inc 13 Task 13.12 — hide the disabled Canva Share2 button
  // until Canva ships. Gated by NEXT_PUBLIC_FEATURE_CANVA via isCanvaEnabled().
  // Previously this rendered an always-enabled button that crashed the
  // CanvaShareDialog when the upstream wasn't ready, so the toggle is a hard
  // render gate, not a disabled state.
  if (!isCanvaEnabled()) return null;
  const cardInput = toFindingCardInput(finding, totalFindings, demoMode);
  return (
    <>
      <Button
        variant="outline"
        size="icon"
        aria-label="Share to Canva"
        onClick={() => setOpen(true)}
        data-testid="hero-canva-share"
      >
        <Share2 className="h-4 w-4" />
      </Button>
      <CanvaShareDialog open={open} onOpenChange={setOpen} finding={cardInput} />
    </>
  );
}
