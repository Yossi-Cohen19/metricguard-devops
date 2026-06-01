"use client";

import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';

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

export function BundleCard({ size, price, label, perScan, discount, recommended, demoted, savingsUsd }: BundleCardProps) {
  const [buying, setBuying] = useState(false);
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
  return (
    <div
      data-testid={`bundle-card-${size}`}
      className={[
        'flex flex-col gap-3 rounded-xl border bg-card p-5 h-full',
        recommended ? 'border-mg-info border-2 shadow-md' : 'border-border',
        demoted ? 'opacity-60' : '',
      ].join(' ').trim()}
    >
      <div className="flex items-center justify-between">
        <p className="text-sm text-muted-foreground">{label}</p>
        {recommended && (
          <span className="text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded bg-mg-info/15 text-mg-info">
            RECOMMENDED
          </span>
        )}
      </div>
      <p
        data-testid={`bundle-card-${size}-lead-price`}
        className={recommended ? 'text-4xl font-bold tabular-nums' : 'text-3xl font-bold tabular-nums'}
      >
        {perScan}
      </p>
      <p className="text-xs text-muted-foreground">per scan · ${price} total</p>
      {savingsUsd > 0 && (
        <p data-testid={`bundle-card-${size}-savings`} className="text-xs text-mg-ok">
          Save ${savingsUsd} vs single-credit pricing
        </p>
      )}
      {discount && (
        <span className="self-start text-[10px] font-medium px-1.5 py-0.5 rounded bg-mg-ok/15 text-mg-ok">{discount}</span>
      )}
      <Button onClick={buy} disabled={buying} className="mt-auto" variant={recommended ? 'default' : 'secondary'}>
        {buying ? 'Redirecting…' : `Buy ${label}`}
      </Button>
    </div>
  );
}
