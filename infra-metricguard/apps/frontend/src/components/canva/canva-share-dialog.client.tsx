'use client';

import { useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { Button } from '@/components/ui/button';
import { ShareButtons } from '@/components/quick-wins/share-buttons.client';
import type { FindingCardInput, SizeKey } from '@/lib/canva/design-builder';

export interface CanvaShareDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  finding: FindingCardInput;
  onConfirm?: (size: SizeKey) => void;
}

const SIZES: { key: SizeKey; label: string }[] = [
  { key: 'square', label: 'Square (1080×1080)' },
  { key: 'link',   label: 'Link preview (1200×630)' },
  { key: 'story',  label: 'Story (1080×1920)' },
];

export function CanvaShareDialog({ open, onOpenChange, finding, onConfirm }: CanvaShareDialogProps) {
  const [size, setSize] = useState<SizeKey>('square');
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/50" />
        <Dialog.Content className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[420px] rounded-lg border bg-background p-6">
          <Dialog.Title className="text-lg font-semibold">Share {finding.ruleId}</Dialog.Title>
          <Dialog.Description className="text-sm text-muted-foreground mt-1">
            Pick a size, then choose how you want to share.
          </Dialog.Description>

          <fieldset className="mt-4 space-y-2" aria-label="Card size">
            {SIZES.map((s) => (
              <label key={s.key} className="flex items-center gap-2 cursor-pointer">
                <input
                  type="radio"
                  name="canva-size"
                  value={s.key}
                  checked={size === s.key}
                  onChange={() => setSize(s.key)}
                  aria-label={s.label}
                />
                <span>{s.label}</span>
              </label>
            ))}
          </fieldset>

          <div className="mt-6 flex items-center justify-between">
            <ShareButtons finding={finding} size={size} />
            <div className="flex items-center gap-2">
              <Dialog.Close asChild>
                <Button variant="ghost">Cancel</Button>
              </Dialog.Close>
              <Button onClick={() => onConfirm?.(size)}>Share</Button>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
