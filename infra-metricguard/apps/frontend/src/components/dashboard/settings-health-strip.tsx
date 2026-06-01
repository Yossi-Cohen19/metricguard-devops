// Spec 2 §8.2(e) — sticky-top horizontal pill row. RSC: no 'use client'.
// Uses --mg-warn / --mg-danger / --mg-ok / --mg-info CSS vars from Plan 1
// Inc 1 Task 1.6. Each pill is a next/link anchor; no interactivity here.

import Link from 'next/link';
import { deriveSettingsHealth, type HealthTone } from '@/lib/settings/health';

interface Props {
  licenseProvisioned: boolean;
  expiresAt: string | null;
  lastWebhookAt: string | null;
  demoMode: boolean;
  tier: string;
}

const TONE_CLASS: Record<HealthTone, string> = {
  ok: 'border-[--mg-ok] text-[--mg-ok]',
  warn: 'border-[--mg-warn] text-[--mg-warn]',
  danger: 'border-[--mg-danger] text-[--mg-danger]',
  info: 'border-[--mg-info] text-[--mg-info]',
};

export function SettingsHealthStrip(props: Props) {
  const pills = deriveSettingsHealth({ ...props, now: Date.now() });
  if (pills.length === 0) return null;
  return (
    <nav
      aria-label="Settings health"
      className="sticky top-0 z-30 -mx-6 mb-6 flex flex-wrap gap-2 border-b border-border bg-background/90 px-6 py-2 backdrop-blur"
    >
      {pills.map((pill) => (
        <Link
          key={pill.id}
          href={pill.hrefAnchor}
          className={`inline-flex items-center rounded-full border px-3 py-1 text-xs font-mono tabular-nums ${TONE_CLASS[pill.tone]}`}
        >
          {pill.label}
        </Link>
      ))}
    </nav>
  );
}
