'use client';

import { useState } from 'react';
import dynamic from 'next/dynamic';
import { Download, ExternalLink, Link as LinkIcon, Loader2, Share2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import type { FindingCardInput, SizeKey } from '@/lib/canva/design-builder';

const CanvaShareDialog = dynamic(
  () => import('@/components/canva/canva-share-dialog.client').then((m) => m.CanvaShareDialog),
  { ssr: false },
);

export interface ShareButtonsProps {
  finding: FindingCardInput;
  size?: SizeKey;
}

export function ShareButtons({ finding, size = 'square' }: ShareButtonsProps) {
  const [busy, setBusy] = useState<'edit' | 'copy' | null>(null);

  function downloadPng() {
    const a = document.createElement('a');
    a.href = `/api/og/share-card/${size}?ruleId=${encodeURIComponent(finding.ruleId)}&savings=${finding.monthlySavings}&rank=${finding.rank}&total=${finding.totalCount}`;
    a.download = `mg-${finding.ruleId}-${finding.monthlySavings}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  async function editInCanva() {
    setBusy('edit');
    try {
      const res = await fetch('/api/canva/share', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ kind: 'card', size, finding }),
      });
      if (res.status === 402) {
        toast.error('Connect your Canva organization in Settings to enable Edit in Canva.');
        return;
      }
      if (res.status === 429) {
        toast.error('Daily Canva export cap reached. Try again tomorrow.');
        return;
      }
      if (!res.ok) {
        toast.error('Canva is unavailable. Please retry.');
        return;
      }
      const { edit_url } = (await res.json()) as { edit_url: string };
      window.open(edit_url, '_blank', 'noopener,noreferrer');
    } finally {
      setBusy(null);
    }
  }

  async function copyShareLink() {
    setBusy('copy');
    try {
      const res = await fetch('/api/canva/share-link', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ kind: 'card', size, findingId: finding.ruleId }),
      });
      if (!res.ok) {
        toast.error('Could not generate share link.');
        return;
      }
      const { url, ttl_days } = (await res.json()) as { url: string; ttl_days: number };
      await navigator.clipboard.writeText(url);
      toast.success(`Share link copied — expires in ${ttl_days} days.`);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="flex items-center gap-1">
      <Button variant="ghost" size="sm" onClick={downloadPng} aria-label="Download PNG">
        <Download className="h-4 w-4" aria-hidden />
      </Button>
      <Button variant="ghost" size="sm" onClick={editInCanva} disabled={busy === 'edit'} aria-label="Edit in Canva">
        {busy === 'edit' ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <ExternalLink className="h-4 w-4" aria-hidden />}
      </Button>
      <Button variant="ghost" size="sm" onClick={copyShareLink} disabled={busy === 'copy'} aria-label="Copy share link">
        {busy === 'copy' ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <LinkIcon className="h-4 w-4" aria-hidden />}
      </Button>
    </div>
  );
}

export interface QuickWinShareButtonProps {
  findingId: string;
  ruleId: string;
}

export function QuickWinShareButton({ findingId, ruleId }: QuickWinShareButtonProps) {
  const [open, setOpen] = useState(false);
  const finding: FindingCardInput = {
    ruleId,
    title: ruleId,
    monthlySavings: 0,
    rank: 0,
    totalCount: 0,
    snippet: '',
    dangerousVar: '',
    demoMode: false,
  };
  void findingId;
  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        aria-label="Share to Canva"
        title={`Share ${ruleId} to Canva`}
        data-rule-id={ruleId}
        onClick={() => setOpen(true)}
      >
        <Share2 className="h-4 w-4" aria-hidden />
      </Button>
      {open && (
        <CanvaShareDialog
          open={open}
          finding={finding}
          onOpenChange={(o) => setOpen(o)}
        />
      )}
    </>
  );
}
