'use client';

import { useCallback } from 'react';
import { Link2 } from 'lucide-react';
import { emitMarketingEvent } from '@/lib/marketing/analytics';
import type { Audience } from '@/lib/faq/audience';

type Props = { current: Audience; origin: string };

const OTHER_SHORT: Record<Audience, { other: Audience; short: string; label: string }> = {
  developer: { other: 'manager', short: 'manager', label: 'engineering leader' },
  manager: { other: 'developer', short: 'dev', label: 'developer' },
};

export function CrossAudienceNudge({ current, origin }: Props) {
  const { other, short, label } = OTHER_SHORT[current];
  const url = `${origin}/faq?audience=${short}`;

  const onCopy = useCallback(() => {
    emitMarketingEvent('faq_cross_audience_link_copy', { other });
    void navigator.clipboard.writeText(url);
  }, [url, other]);

  return (
    <p className="mt-12 text-center text-sm text-muted-foreground">
      Sharing this with your {label}? Send them{' '}
      <code className="rounded bg-card/40 px-1.5 py-0.5 font-mono text-xs">
        /faq?audience={short}
      </code>{' '}
      — their toggle persists.{' '}
      <button
        type="button"
        onClick={onCopy}
        className="ml-2 inline-flex items-center gap-1.5 rounded-md border border-border bg-card/30 px-2.5 py-1 text-xs text-foreground hover:border-foreground/30"
        aria-label="Copy share link"
      >
        <Link2 className="h-3.5 w-3.5" aria-hidden="true" /> Copy share link
      </button>
    </p>
  );
}
