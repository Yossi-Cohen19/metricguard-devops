'use client';

import { useState } from 'react';
import { cn } from '@/lib/utils';

type Currency = 'usd';
type Period = 'monthly' | 'annual';

export interface BillingToggleProps {
  /** True when STRIPE_PRICE_ENTERPRISE_ANNUAL is set in the API env. */
  annualSkuAvailable: boolean;
  onPeriodChange?: (period: Period) => void;
}

export function BillingToggle({ annualSkuAvailable, onPeriodChange }: BillingToggleProps) {
  const [currency] = useState<Currency>('usd');
  const [period, setPeriod] = useState<Period>('monthly');

  function selectPeriod(next: Period) {
    setPeriod(next);
    onPeriodChange?.(next);
  }

  return (
    <div className="inline-flex items-center gap-4">
      {/* Currency segmented control */}
      <div role="group" aria-label="Currency" className="inline-flex overflow-hidden rounded-lg border border-border">
        <button
          type="button"
          aria-pressed={currency === 'usd'}
          className="px-3 py-1.5 text-xs font-medium bg-foreground text-background"
        >
          USD
        </button>
        <button
          type="button"
          disabled
          aria-pressed="false"
          title="Coming soon"
          className="px-3 py-1.5 text-xs font-medium text-muted-foreground/60 cursor-not-allowed"
        >
          EUR
        </button>
        <button
          type="button"
          disabled
          aria-pressed="false"
          title="Coming soon"
          className="px-3 py-1.5 text-xs font-medium text-muted-foreground/60 cursor-not-allowed"
        >
          GBP
        </button>
      </div>

      {/* Period segmented control — Annual only rendered when SKU exists */}
      <div role="group" aria-label="Billing period" className="inline-flex overflow-hidden rounded-lg border border-border">
        <button
          type="button"
          aria-pressed={period === 'monthly'}
          onClick={() => selectPeriod('monthly')}
          className={cn(
            'px-3 py-1.5 text-xs font-medium',
            period === 'monthly' ? 'bg-foreground text-background' : 'text-muted-foreground',
          )}
        >
          Monthly
        </button>
        {annualSkuAvailable && (
          <button
            type="button"
            aria-pressed={period === 'annual'}
            onClick={() => selectPeriod('annual')}
            className={cn(
              'px-3 py-1.5 text-xs font-medium',
              period === 'annual' ? 'bg-foreground text-background' : 'text-muted-foreground',
            )}
          >
            Annual
          </button>
        )}
      </div>
    </div>
  );
}
