"use client";

import { useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { DURATION, EASE } from '@/lib/motion';

export interface BundleCardProps {
  size: number;
  price: number;
  label: string;
  perScan: string;
  discount: string | null;
  recommended: boolean;
  demoted: boolean;
  savingsUsd: number; // 0 for single-credit (no ghost line)
}

export function BundleCard({ size, price, label, perScan, recommended, demoted, savingsUsd }: BundleCardProps) {
  const [buying, setBuying] = useState(false);
  const reduce = useReducedMotion();
  async function buy() {
    setBuying(true);
    try {
      const res = await fetch('/api/credits/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bundle: size }),
      });
      const data = await res.json();
      if (data.url) window.location.href = data.url;
      else toast.error(data.error ?? 'Purchase failed');
    } finally { setBuying(false); }
  }

  const rootClass = [
    'flex flex-col gap-3 rounded-xl border bg-card p-5 h-full',
    recommended ? 'border-mg-info border-2 shadow-md' : 'border-border',
    demoted ? 'opacity-60' : '',
  ].join(' ').trim();

  const body = (
    <>
      <div className="flex items-center justify-between">
        <p className="text-sm text-muted-foreground">{label}</p>
        {recommended && (
          <span className="text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded bg-mg-info/15 text-mg-info">
            RECOMMENDED
          </span>
        )}
      </div>
      {savingsUsd > 0 && (
        <p
          data-testid={`bundle-card-${size}-savings`}
          className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground"
        >
          Save ${savingsUsd} vs single-credit pricing
        </p>
      )}
      {/* Plan 4 Phase 3 Inc 13 Task 13.11 — JetBrains Mono + tabular-nums
          on /credits pricing numerals (Spec §8.2 / Bold-Editorial type
          ramp). The font-mono token maps to --font-mono (JetBrains Mono)
          loaded in app/layout.tsx. */}
      <p
        data-testid={`bundle-card-${size}-lead-price`}
        className={
          recommended
            ? 'text-4xl font-mono font-bold tabular-nums'
            : 'text-3xl font-mono font-bold tabular-nums'
        }
      >
        {perScan}
      </p>
      <p
        data-testid={`bundle-card-${size}-total-price`}
        className="text-xs text-muted-foreground"
      >
        per scan ·{' '}
        <span className="font-mono tabular-nums">${price}</span> total
      </p>
      <Button onClick={buy} disabled={buying} className="mt-auto" variant={recommended ? 'default' : 'secondary'}>
        {buying ? 'Redirecting…' : `Buy ${label}`}
      </Button>
    </>
  );

  if (recommended && !reduce) {
    return (
      <motion.div
        data-testid={`bundle-card-${size}`}
        data-motion-layout-id="bundle-card-recommended"
        layoutId="bundle-card-recommended"
        whileHover={{ scale: 1.04 }}
        transition={{ duration: DURATION.fast, ease: EASE.outQuart }}
        className={rootClass}
      >
        {body}
      </motion.div>
    );
  }
  return (
    <div data-testid={`bundle-card-${size}`} className={rootClass}>
      {body}
    </div>
  );
}
