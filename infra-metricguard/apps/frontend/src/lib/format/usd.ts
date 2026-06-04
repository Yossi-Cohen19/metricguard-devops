// Audit batch rank=16 — locale-locked currency formatters.
//
// `toLocaleString()` without an explicit locale formats with the runtime's
// detected locale. Server-side Node defaults to 'en-US'; the browser uses
// `navigator.language`, which varies. The result: SSR HTML for a non-en-US
// user (e.g. de-DE) renders `12.500` while the client hydrates as `12,500`,
// React logs a hydration mismatch, and the dashboard flashes the wrong shape
// briefly on every cold load.
//
// Lock everything currency-shaped to en-US — the dashboard's copy is en-US,
// the contracts and invoices are USD-only, and a thousands-separator is a
// design decision, not a personalization. Components import these helpers
// instead of calling `toLocaleString()` directly.

// Plan 4 Phase 3 Inc 5 Task 5.5 (GAP 12) — `formatUsd` / `formatUsdCents`
// now delegate to the canonical `formatCurrency` helper so every marketing
// USD render goes through one Intl.NumberFormat path. `formatUsdCompact`
// keeps its own compact-notation formatter (no equivalent in formatCurrency
// since compact notation is dashboard-only).
import { formatCurrency } from './currency';

const usdCompact = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  notation: 'compact',
  maximumFractionDigits: 1,
});

/** Format a USD value with thousands separators and no decimal — e.g. $12,345. */
export function formatUsd(value: number): string {
  return formatCurrency(value);
}

/** Format a USD value with two decimals — e.g. $12,345.67. */
export function formatUsdCents(value: number): string {
  return formatCurrency(value, { withCents: true });
}

/** Format a USD value in compact notation — e.g. $12.3K, $1.2M. */
export function formatUsdCompact(value: number): string {
  return usdCompact.format(value);
}
