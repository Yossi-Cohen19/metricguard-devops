'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { useRouter, usePathname } from 'next/navigation';
import { AUDIENCES, STORAGE_KEY, type Audience } from '@/lib/faq/audience';
import { emitMarketingEvent } from '@/lib/marketing/analytics';
import { DURATION, EASE, SPRING } from '@/lib/motion';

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

export function AudienceToggle({ current }: { current: Audience }) {
  const router = useRouter();
  const pathname = usePathname();
  const [sticky, setSticky] = useState(false);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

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
          'z-30 mx-auto w-full',
          sticky
            ? 'sticky top-16 border-b border-border/40 bg-background/80 py-3 backdrop-blur-md'
            : 'relative py-6',
        ].join(' ')}
      >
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
                  'relative z-10 flex-1 rounded-full px-4 text-sm font-medium transition-colors',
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
