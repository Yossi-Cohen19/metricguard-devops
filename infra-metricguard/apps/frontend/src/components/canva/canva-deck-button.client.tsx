'use client';

import { useState } from 'react';
import { Loader2, FileText } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import type { DeckInput } from '@/lib/canva/design-builder';

export interface CanvaDeckButtonProps {
  deck: Omit<DeckInput, 'seedAssetIds'>;
  disabledReason?: string;
}

export function CanvaDeckButton({ deck, disabledReason }: CanvaDeckButtonProps) {
  const [busy, setBusy] = useState(false);
  async function onClick() {
    setBusy(true);
    try {
      const res = await fetch('/api/canva/share', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ kind: 'deck', deck }),
      });
      if (res.status === 402) { toast.error('Connect Canva in Settings first.'); return; }
      if (res.status === 429) { toast.error('Daily Canva export cap reached.'); return; }
      if (!res.ok)            { toast.error('Canva is unavailable. Please retry.'); return; }
      const { edit_url } = (await res.json()) as { edit_url: string };
      window.open(edit_url, '_blank', 'noopener,noreferrer');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Button
      onClick={onClick}
      disabled={busy || Boolean(disabledReason)}
      title={disabledReason}
      className="bg-purple-600 hover:bg-purple-700 text-white"
      aria-label={disabledReason ? `Export Deck unavailable: ${disabledReason}` : "Export Deck"}
    >
      {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden /> : <FileText className="mr-2 h-4 w-4" aria-hidden />}
      Export Deck
    </Button>
  );
}
