// Spec 2 §8.2(e) — sticky-top horizontal pill row. RSC: no 'use client'.
// Uses --mg-warn / --mg-danger / --mg-ok / --mg-info CSS vars from Plan 1
// Inc 1 Task 1.6. Each pill is a next/link anchor; no interactivity here.

import Link from 'next/link';
import { deriveSettingsHealth, type HealthTone } from '@/lib/settings/health';

interface Props {
  licenseProvisioned: boolean;
  expiresAt: string | null;
  lastWebhookAt: string | null;
  showWebhookHealth: boolean;
  tier: string;
}

const TONE_CLASS: Record<HealthTone, string> = {
  ok:     'border-[hsl(var(--mg-ok))] text-[hsl(var(--mg-ok))] bg-[hsl(var(--mg-ok)/0.08)]',
  warn:   'border-[hsl(var(--mg-warn))] text-[hsl(var(--mg-warn))] bg-[hsl(var(--mg-warn)/0.10)]',
  danger: 'border-[hsl(var(--mg-danger))] text-[hsl(var(--mg-danger))] bg-[hsl(var(--mg-danger)/0.10)]',
  info:   'border-[hsl(var(--mg-info))] text-[hsl(var(--mg-info))] bg-[hsl(var(--mg-info)/0.08)]',
};

export function SettingsHealthStrip(props: Props) {
  const pills = deriveSettingsHealth({ ...props, now: Date.now() });
  if (pills.length === 0) return null;
  return (
    <div className="relative -mx-6 mb-6">
      <nav
        aria-label="Settings health"
        className="sticky top-0 z-30 flex flex-nowrap items-center gap-2 overflow-x-auto snap-x scroll-px-6 border-b border-border bg-background/90 px-6 py-2 backdrop-blur [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {pills.map((pill) => (
          <Link
            key={pill.id}
            href={pill.hrefAnchor}
            className={`inline-flex shrink-0 snap-start items-center rounded-full border px-3 py-1 text-xs font-mono tabular-nums ${TONE_CLASS[pill.tone]}`}
          >
            {pill.label}
          </Link>
        ))}
      </nav>
      <span
        data-testid="strip-fade-right"
        aria-hidden="true"
        className="pointer-events-none absolute right-0 top-0 h-full w-8 bg-gradient-to-l from-background to-transparent md:hidden"
      />
    </div>
  );
}
