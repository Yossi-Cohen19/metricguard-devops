"use client";

import { useMemo, useState } from 'react';
import { Gauge } from 'lucide-react';
import { CREDIT_BUNDLES, CREDIT_BASE_PRICE } from '@/lib/pricing';
import { BundleCard, formatPerCreditLabel } from './bundle-card.client';

export function BundleLadder() {
  const [previewSize, setPreviewSize] = useState<number | null>(25);
  const preview = useMemo(() => {
    const bundle =
      CREDIT_BUNDLES.find((b) => b.size === previewSize) ??
      CREDIT_BUNDLES.find((b) => b.size === 25) ??
      CREDIT_BUNDLES[0];
    const savings = bundle.size === 1 ? 0 : bundle.size * CREDIT_BASE_PRICE - bundle.price;
    const projectedDays = Math.max(7, Math.round((bundle.size / 10) * 30));
    return {
      ...bundle,
      savings,
      projectedDays,
      percent: Math.min(100, Math.max(8, (bundle.size / 50) * 100)),
    };
  }, [previewSize]);

  return (
    <section aria-labelledby="bundle-ladder-h">
      <div className="mb-4 max-w-2xl">
        <p className="mb-2 font-mono text-xs uppercase tracking-wider text-muted-foreground">
          Scan runway
        </p>
        <h2 id="bundle-ladder-h" className="text-2xl font-bold tracking-tight">Buy credits</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          Choose enough runway for your current CI cadence; volume bundles lower the
          per-scan cost without turning into a subscription.
        </p>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-stretch">
        {CREDIT_BUNDLES.map((b) => {
          const recommended = b.size === 25;
          const demoted = b.size === 1;
          const savings = b.size === 1 ? 0 : b.size * CREDIT_BASE_PRICE - b.price;
          return (
            <BundleCard
              key={b.size}
              size={b.size}
              price={b.price}
              label={b.label}
              perScan={b.perScan}
              discount={b.discount}
              recommended={recommended}
              demoted={demoted}
              savingsUsd={savings}
              previewActive={preview.size === b.size}
              onPreview={setPreviewSize}
              onPreviewEnd={() => setPreviewSize(null)}
            />
          );
        })}
      </div>
      <div
        data-testid="bundle-runway-preview"
        className="mt-4 grid gap-4 rounded-xl border border-primary/20 bg-card/80 p-4 shadow-[0_18px_80px_rgba(59,130,246,0.12)] backdrop-blur md:grid-cols-[1fr_auto]"
      >
        <div>
          <div className="flex items-center gap-2">
            <Gauge aria-hidden="true" className="h-4 w-4 text-primary" />
            <p className="text-sm font-semibold">Projected scan runway</p>
          </div>
          <div className="mt-4 h-2 overflow-hidden rounded-full border border-border bg-background">
            <div
              className="h-full rounded-full bg-gradient-to-r from-primary via-mg-info to-severity-resolved transition-all duration-300"
              style={{ width: `${preview.percent}%` }}
              aria-hidden="true"
            />
          </div>
          <div className="mt-2 flex justify-between gap-3 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
            <span>{preview.label}</span>
            <span>{preview.projectedDays}d model</span>
          </div>
        </div>
        <div className="rounded-lg border border-border/80 bg-background/50 p-4 md:min-w-64">
          <p className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
            Bundle economics
          </p>
          <p className="mt-2 text-2xl font-bold tabular-nums">
            {formatPerCreditLabel(preview.perScan)}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            <span className="font-mono font-semibold tabular-nums text-primary">
              ${preview.price} total
            </span>
            {preview.savings > 0 ? ` · saves $${preview.savings}` : ''}
          </p>
        </div>
      </div>
      <p data-testid="bundle-ladder-disclosure" className="text-xs text-muted-foreground mt-4">
        1 credit = 1 full scan with all MetricGuard engines · Credits never expire.
      </p>
    </section>
  );
}
