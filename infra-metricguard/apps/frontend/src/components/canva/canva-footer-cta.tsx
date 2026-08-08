import type { DeckInput } from '@/lib/canva/design-builder';
import { isCanvaEnabled } from '@/lib/feature-flags';
import { CanvaDeckButton } from './canva-deck-button.client';

export interface CanvaFooterCtaProps {
  deck: Omit<DeckInput, 'seedAssetIds'>;
  disabledReason?: string;
}

// Plan 4 Phase 3 Inc 13 Task 13.13 — gated footer CTA. Renders nothing
// unless `NEXT_PUBLIC_FEATURE_CANVA=1`. The top-right PDF export button on
// /overview is intentionally preserved alongside this: PDF is for board
// decks, Canva is for editable presentations (Spec §4 section 9).
export function CanvaFooterCta({ deck, disabledReason }: CanvaFooterCtaProps) {
  if (!isCanvaEnabled()) return null;
  return (
    <section
      data-testid="overview-section-canva-footer"
      className="mt-12 rounded-lg border border-purple-500/30 bg-purple-500/5 p-6 flex items-center justify-between"
    >
      <div>
        <h3 className="text-lg font-semibold">Export this dashboard as a Canva deck.</h3>
        <p className="text-sm text-muted-foreground mt-1">
          3 slides — cover, headline number, top wasters. Editable in Canva, ready for the CFO.
        </p>
      </div>
      <CanvaDeckButton deck={deck} disabledReason={disabledReason} />
    </section>
  );
}
