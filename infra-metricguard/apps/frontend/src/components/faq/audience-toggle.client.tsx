'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { useRouter, usePathname } from 'next/navigation';
import { AUDIENCES, STORAGE_KEY, type Audience } from '@/lib/faq/audience';
import { emitMarketingEvent } from '@/lib/marketing/analytics';
import { DURATION, EASE, SPRING } from '@/lib/motion';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';

// Task 5.7: long-form URL per Spec §6 (`?audience=everyone|developer|manager`).
// `dev` legacy short alias remains ACCEPTED by audienceFromString for back-compat.
const URL_SHORT: Record<Audience, string> = {
  everyone: 'everyone',
  developer: 'developer',
  manager: 'manager',
};

const LABELS: Record<Audience, string> = {
  everyone: 'For everyone',
  developer: "I'm a developer",
  manager: "I'm a manager",
};

interface AudienceToggleProps {
  current: Audience;
  // Inc 3 Task 3.4 — Spec §6.1 first-visit Radix Tooltip nudge.
  // When true, the toggle pill renders a one-shot Tooltip pointing at it
  // with "New here? Pick the lens that matches your job — we'll remember."
  // Auto-dismisses after 6s and on first selection.
  firstVisit?: boolean;
}

export function AudienceToggle({ current, firstVisit = false }: AudienceToggleProps) {
  const router = useRouter();
  const pathname = usePathname();
  const [sticky, setSticky] = useState(false);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  // Inc 3 Task 3.4 — first-visit tooltip state.
  const [tipOpen, setTipOpen] = useState(firstVisit);
  useEffect(() => {
    if (!tipOpen) return;
    const t = window.setTimeout(() => setTipOpen(false), 6000);
    return () => window.clearTimeout(t);
  }, [tipOpen]);

  useEffect(() => {
    const el = sentinelRef.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([entry]) => setSticky(!entry.isIntersecting),
      { rootMargin: '0px 0px 0px 0px', threshold: 0 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    try { window.localStorage.setItem(STORAGE_KEY, current); } catch { /* silent */ }
  }, [current]);

  const handleSelect = useCallback(
    (next: Audience) => {
      // Task 3.4 — dismiss first-visit tooltip on any interaction.
      setTipOpen(false);
      if (next === current) return;
      try { window.localStorage.setItem(STORAGE_KEY, next); } catch { /* silent */ }
      router.replace(`${pathname}?audience=${URL_SHORT[next]}`, { scroll: false });
      emitMarketingEvent('faq_audience_toggle', { from: current, to: next });
    },
    [current, pathname, router],
  );

  return (
    <>
      <div ref={sentinelRef} aria-hidden="true" />
      <div
        className={[
          // Task 3.2 — mobile-fit container width: outer wrapper carries
          // w-full + px-4 md:px-0 so the toggle breathes on iPhone-SE-class
          // viewports while preserving max-w-lg on the inner pill.
          'z-30 mx-auto w-full px-4 md:px-0',
          sticky
            ? 'sticky top-16 border-b border-border/40 bg-background/80 py-3 backdrop-blur-md'
            : 'relative py-6',
        ].join(' ')}
      >
        <TooltipProvider delayDuration={0}>
          <Tooltip open={tipOpen} onOpenChange={setTipOpen}>
            <TooltipTrigger asChild>
              <div
                role="radiogroup"
                aria-label="Choose your audience"
                // Task 5.7: widen from max-w-md → max-w-lg to fit 3 pills comfortably.
                className="relative mx-auto flex h-12 max-w-lg items-center rounded-full border border-border bg-card/30 p-1"
              >
                {AUDIENCES.map((aud) => {
                  const active = aud === current;
                  return (
                    <button
                      key={aud}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => handleSelect(aud)}
                      className={[
                        // Task 3.2 — Spec §6.1: text-base in h-12 pills (was text-sm).
                        'relative z-10 flex-1 rounded-full px-4 text-base font-medium transition-colors',
                        active ? 'text-white' : 'text-muted-foreground hover:text-foreground',
                      ].join(' ')}
                    >
                      {active && (
                        <motion.span
                          layoutId="audience-pill"
                          className="absolute inset-0 -z-10 rounded-full bg-[var(--mg-danger,theme(colors.red.600))] shadow-inner"
                          transition={SPRING.snappy}
                        />
                      )}
                      {LABELS[aud]}
                    </button>
                  );
                })}
              </div>
            </TooltipTrigger>
            <TooltipContent side="top" align="center" className="max-w-xs text-sm">
              New here? Pick the lens that matches your job — we&apos;ll remember.
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
        {!sticky && (
          <motion.div
            data-testid="faq-toggle-underline"
            initial={{ scaleX: 0 }}
            animate={{ scaleX: 1 }}
            transition={{ duration: DURATION.base, ease: EASE.outQuart }}
            className="mx-auto mt-2 h-[3px] w-24 origin-center rounded-full bg-[var(--mg-danger,theme(colors.red.600))]"
            aria-hidden="true"
          />
        )}
      </div>
    </>
  );
}
