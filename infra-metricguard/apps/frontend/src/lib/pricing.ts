/**
 * Single source of truth for displayed MetricGuard pricing.
 *
 * Launch pricing (Sprint D1): $50 per scan, $999/mo Enterprise. Credit bundles
 * keep the prior discount tiers (20% / 36%) scaled to the $50 base.
 *
 * IMPORTANT: the bundle `price` values must match the dollar amounts of the
 * Stripe price IDs configured in the API env (STRIPE_CREDIT_PRICE_1/5/10/25/50).
 * Update both together. These are display-only; checkout uses the Stripe IDs.
 */

export interface CreditBundle {
  size: number;
  /** Total USD charged for the bundle. */
  price: number;
  label: string;
  /** Pre-formatted per-scan equivalent, e.g. "$40.00". */
  perScan: string;
  /** Discount badge text, or null for the single-credit base price. */
  discount: string | null;
}

/** USD list price for a single scan (1 credit). */
export const CREDIT_BASE_PRICE = 50;

/** Enterprise subscription, USD per month. */
export const ENTERPRISE_MONTHLY_USD = 999;

export const CREDIT_BUNDLES: readonly CreditBundle[] = [
  { size: 1, price: 50, label: "1 credit", perScan: "$50.00", discount: null },
  { size: 5, price: 200, label: "5 credits", perScan: "$40.00", discount: "Save 20%" },
  { size: 10, price: 400, label: "10 credits", perScan: "$40.00", discount: "Save 20%" },
  { size: 25, price: 800, label: "25 credits", perScan: "$32.00", discount: "Save 36%" },
  { size: 50, price: 1600, label: "50 credits", perScan: "$32.00", discount: "Save 36%" },
] as const;
