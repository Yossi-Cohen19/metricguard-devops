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

const usdInteger = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 0,
});

const usdWithCents = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const usdCompact = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  notation: 'compact',
  maximumFractionDigits: 1,
});

/** Format a USD value with thousands separators and no decimal — e.g. $12,345. */
export function formatUsd(value: number): string {
  return usdInteger.format(value);
}

/** Format a USD value with two decimals — e.g. $12,345.67. */
export function formatUsdCents(value: number): string {
  return usdWithCents.format(value);
}

/** Format a USD value in compact notation — e.g. $12.3K, $1.2M. */
export function formatUsdCompact(value: number): string {
  return usdCompact.format(value);
}
