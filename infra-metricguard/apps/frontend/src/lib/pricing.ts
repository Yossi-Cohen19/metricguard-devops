/**
 * Single source of truth for displayed MetricGuard pricing.
 *
 * Live pricing (2026-07-06): $25 per scan, $750/mo Enterprise. Credit bundles
 * keep a monotonic volume ladder down to $15/scan.
 *
 * IMPORTANT: the bundle `price` values must match the dollar amounts of the
 * Stripe price IDs configured in the API env (STRIPE_CREDIT_PRICE_1/5/10/25/50).
 * Update both together. These are display-only; checkout uses the Stripe IDs.
 *
 * 2026-07-06 — Stripe live prices and production API env were re-pointed to
 * this ladder before the public copy changed. Checkout uses Stripe price IDs;
 * these values are display-only and must remain in sync with prod config.
 */

export interface CreditBundle {
  size: number;
  /** Total USD charged for the bundle. */
  price: number;
  label: string;
  /** Pre-formatted per-scan equivalent, e.g. "$20.00". */
  perScan: string;
  /** Discount badge text, or null for the single-credit base price. */
  discount: string | null;
}

/** USD list price for a single scan (1 credit). */
export const CREDIT_BASE_PRICE = 25;

/** Enterprise subscription, USD per month. */
export const ENTERPRISE_MONTHLY_USD = 750;

/** Lowest displayed per-scan bundle price. */
export const CREDIT_MIN_PER_SCAN = 15;

/**
 * Reserved annual-prepay discount for the day an annual Enterprise Stripe SKU
 * exists. The public pricing card is monthly-only until checkout is wired.
 *
 * Display-only: actual annual checkout uses the `STRIPE_PRICE_ENTERPRISE_ANNUAL`
 * SKU when it ships.
 */
export const ANNUAL_DISCOUNT = 0.2;

/** Return the annual-billed equivalent monthly price (rounded to nearest USD). */
export function annualMonthly(monthly: number): number {
  return Math.round(monthly * (1 - ANNUAL_DISCOUNT));
}

export const CREDIT_BUNDLES: readonly CreditBundle[] = [
  { size: 1, price: 25, label: "1 credit", perScan: "$25.00", discount: null },
  { size: 5, price: 100, label: "5 credits", perScan: "$20.00", discount: "Save 20%" },
  { size: 10, price: 175, label: "10 credits", perScan: "$17.50", discount: "Save 30%" },
  { size: 25, price: 400, label: "25 credits", perScan: "$16.00", discount: "Save 36%" },
  { size: 50, price: 750, label: "50 credits", perScan: "$15.00", discount: "Save 40%" },
] as const;
