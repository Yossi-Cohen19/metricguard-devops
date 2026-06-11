"use client";

import { useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { DURATION, EASE } from '@/lib/motion';
import { cn } from '@/lib/utils';

export function formatPerCreditLabel(perScan: string) {
  return `${perScan.replace(/\.00$/, '')}/credit`;
}

export interface BundleCardProps {
  size: number;
  price: number;
  label: string;
  perScan: string;
  discount: string | null;
  recommended: boolean;
  demoted: boolean;
  savingsUsd: number; // 0 for single-credit (no ghost line)
  previewActive?: boolean;
  onPreview?: (size: number) => void;
  onPreviewEnd?: () => void;
}

export function BundleCard({
  size,
  price,
  label,
  perScan,
  recommended,
  demoted,
  savingsUsd,
  previewActive,
  onPreview,
  onPreviewEnd,
}: BundleCardProps) {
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

  const rootClass = cn(
    'relative flex h-full flex-col gap-3 overflow-hidden rounded-xl border bg-card/80 p-5 transition-all duration-300',
    'before:pointer-events-none before:absolute before:inset-x-0 before:top-0 before:h-px before:bg-gradient-to-r before:from-transparent before:via-primary/50 before:to-transparent before:opacity-0 before:transition-opacity',
    recommended
      ? 'border-mg-info/70 bg-[radial-gradient(circle_at_top_right,hsl(var(--primary)/0.16),transparent_42%)] shadow-[0_18px_80px_rgba(59,130,246,0.18)] before:opacity-100'
      : demoted
        ? 'border-border/60 bg-card/55'
        : 'border-border/80',
    previewActive && 'ring-1 ring-primary/45 shadow-[0_16px_70px_rgba(59,130,246,0.16)]',
  );
  const previewHandlers = {
    onPointerEnter: () => onPreview?.(size),
    onPointerLeave: onPreviewEnd,
    onFocus: () => onPreview?.(size),
    onBlur: onPreviewEnd,
  };

  const body = (
    <>
      <div className="flex items-center justify-between">
        <p className="text-sm text-muted-foreground">{label}</p>
        {recommended && (
          <span className="rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-primary">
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
        {formatPerCreditLabel(perScan)}
      </p>
      <p
        data-testid={`bundle-card-${size}-total-price`}
        className="text-xs text-muted-foreground"
      >
        bundle total ·{' '}
        <span className="font-mono font-semibold tabular-nums text-primary">
          ${price} total
        </span>
      </p>
      <Button onClick={buy} disabled={buying} className="mt-auto" variant="default">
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
        {...previewHandlers}
      >
        {body}
      </motion.div>
    );
  }
  return (
    <div data-testid={`bundle-card-${size}`} className={rootClass} {...previewHandlers}>
      {body}
    </div>
  );
}
