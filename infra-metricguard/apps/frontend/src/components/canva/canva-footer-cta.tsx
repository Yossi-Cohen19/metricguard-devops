import type { DeckInput } from '@/lib/canva/design-builder';
import { CanvaDeckButton } from './canva-deck-button.client';

export interface CanvaFooterCtaProps {
  deck: Omit<DeckInput, 'seedAssetIds'>;
}

export function CanvaFooterCta({ deck }: CanvaFooterCtaProps) {
  return (
    <section className="mt-12 rounded-lg border border-purple-500/30 bg-purple-500/5 p-6 flex items-center justify-between">
      <div>
        <h3 className="text-lg font-semibold">Export this dashboard as a Canva deck.</h3>
        <p className="text-sm text-muted-foreground mt-1">
          3 slides — cover, headline number, top wasters. Editable in Canva, ready for the CFO.
        </p>
      </div>
      <CanvaDeckButton deck={deck} />
    </section>
  );
}
