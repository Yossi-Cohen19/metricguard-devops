// Plan 4 Phase 3 Inc 5 Task 5.5 (GAP 12) — canonical currency formatter for the
// marketing surface. Every visible USD literal on landing / pricing / faq /
// docs flows through this helper. CI grep in
// `scripts/ci/check-currency-literals.sh` enforces the convention.
//
// Locale-locked to en-US to avoid SSR/CSR hydration drift (the dashboard's
// copy + invoices are USD-only — a thousands-separator is a design decision,
// not a personalization).

const usdInteger = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

const usdWithCents = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export interface FormatCurrencyOptions {
  /** Include two-decimal cents output (default false → whole dollars). */
  withCents?: boolean;
}

/**
 * Canonical currency renderer for the marketing surface.
 *
 *   formatCurrency(47000)                     → "$47,000"
 *   formatCurrency(0.006, { withCents: true }) → "$0.01"
 *   formatCurrency(-1234)                     → "-$1,234"
 */
export function formatCurrency(value: number, opts: FormatCurrencyOptions = {}): string {
  const { withCents = false } = opts;
  return (withCents ? usdWithCents : usdInteger).format(value);
}
