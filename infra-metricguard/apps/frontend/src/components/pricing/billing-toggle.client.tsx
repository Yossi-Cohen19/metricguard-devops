'use client';

import { useState } from 'react';
import { cn } from '@/lib/utils';

type Currency = 'usd';
export type Billing = 'monthly' | 'annual';

export interface BillingToggleProps {
  /**
   * Controlled mode (Task 5.8): parent owns the billing period state and gets
   * notified via `onChange`. When `value`/`onChange` are provided, both Monthly
   * and Annual buttons always render (the Annual toggle is the whole point) and
   * `annualSkuAvailable` is ignored.
   */
  value?: Billing;
  onChange?: (next: Billing) => void;

  /**
   * Legacy uncontrolled mode (pre-Task-5.8 standalone page-level toggle).
   * When `value`/`onChange` are not provided, the component owns its own
   * `period` state and only renders the Annual button when
   * `annualSkuAvailable` is true (gating it on `STRIPE_PRICE_ENTERPRISE_ANNUAL`).
   */
  annualSkuAvailable?: boolean;
  onPeriodChange?: (period: Billing) => void;
}

export function BillingToggle({
  value,
  onChange,
  annualSkuAvailable = false,
  onPeriodChange,
}: BillingToggleProps) {
  const controlled = value !== undefined && onChange !== undefined;
  const [currency] = useState<Currency>('usd');
  const [internalPeriod, setInternalPeriod] = useState<Billing>('monthly');
  const period: Billing = controlled ? (value as Billing) : internalPeriod;

  function selectPeriod(next: Billing) {
    if (controlled) {
      onChange?.(next);
    } else {
      setInternalPeriod(next);
      onPeriodChange?.(next);
    }
  }

  // In controlled mode both buttons always render. In legacy uncontrolled mode
  // we honor the SKU gate.
  const showAnnual = controlled ? true : annualSkuAvailable;

  return (
    <div className="inline-flex items-center gap-4">
      {/* Currency segmented control */}
      <div
        role="group"
        aria-label="Currency"
        className="inline-flex overflow-hidden rounded-lg border border-border"
      >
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

      {/* Period segmented control — Spec §5.2 last line: hidden entirely when
          no Annual SKU exists (avoid the broken-looking single-button Monthly
          stub). Controlled mode always renders both. */}
      {showAnnual && (
        <div
          role="group"
          aria-label="Billing period"
          className="inline-flex items-center overflow-hidden rounded-lg border border-border"
        >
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
        </div>
      )}

      {/* Discount hint — only meaningful when the Annual option is reachable.
          Rendered as a sibling so the Annual button's accessible name stays
          exactly "Annual" (Task 5.8 contract). */}
      {showAnnual && (
        <span className="text-xs text-[color:var(--mg-ok)]">save 20%</span>
      )}
    </div>
  );
}
