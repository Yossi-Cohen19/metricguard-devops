'use client';

import { useCallback, useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { Link2 } from 'lucide-react';
import { emitMarketingEvent } from '@/lib/marketing/analytics';
import type { Audience } from '@/lib/faq/audience';
import { SPRING } from '@/lib/motion';

// Task 5.7: the cross-audience nudge only makes sense for the persona lenses
// (developer ↔ manager). The 'everyone' lens has no opposite persona to share
// with, so the page gates this component on `audience !== 'everyone'`.
type PersonaAudience = Exclude<Audience, 'everyone'>;

type Props = { current: PersonaAudience; origin: string };

// `short` is the URL-form audience param. We deliberately keep `dev` for the
// manager→developer direction (matching the legacy short alias accepted by
// audienceFromString) and `manager` for the developer→manager direction.
// `label` is the human label rendered in the toast.
const OTHER_SHORT: Record<PersonaAudience, { other: PersonaAudience; short: string; label: string }> = {
  developer: { other: 'manager', short: 'manager', label: 'engineering leader' },
  manager: { other: 'developer', short: 'dev', label: 'developer' },
};

export function CrossAudienceNudge({ current, origin }: Props) {
  const { other, short, label } = OTHER_SHORT[current];
  const url = `${origin}/faq?audience=${short}`;
  // Inc 3 Task 3.7 — "Link copied" toast state. Auto-dismisses after 1.8s.
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(false), 1800);
    return () => window.clearTimeout(t);
  }, [copied]);

  const onCopy = useCallback(() => {
    emitMarketingEvent('faq_cross_audience_link_copy', { other });
    void navigator.clipboard.writeText(url).then(() => setCopied(true));
  }, [url, other]);

  return (
    <p className="mt-12 text-center text-sm text-muted-foreground">
      Sharing this with your {label}? Send them{' '}
      <code className="rounded bg-card/40 px-1.5 py-0.5 font-mono text-xs">
        /faq?audience={short}
      </code>{' '}
      — toggle persists in their browser.{' '}
      <button
        type="button"
        onClick={onCopy}
        className="ml-2 inline-flex items-center gap-1.5 rounded-md border border-border bg-card/30 px-2.5 py-1 text-xs text-foreground hover:border-foreground/30"
        aria-label="Copy share link"
      >
        <Link2 className="h-3.5 w-3.5" aria-hidden="true" /> Copy share link
      </button>
      {copied && (
        <motion.span
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          transition={SPRING.snappy}
          className="ml-2 text-xs text-[var(--mg-ok,theme(colors.emerald.400))]"
          role="status"
        >
          Link copied — opens straight to the {label} view.
        </motion.span>
      )}
    </p>
  );
}
