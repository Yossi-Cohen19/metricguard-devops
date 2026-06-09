/**
 * Single source of truth for displayed MetricGuard pricing.
 *
 * Launch pricing (Sprint D1): $50 per scan, $999/mo Enterprise. Credit bundles
 * keep the prior discount tiers (20% / 36% / 40%) scaled to the $50 base.
 *
 * IMPORTANT: the bundle `price` values must match the dollar amounts of the
 * Stripe price IDs configured in the API env (STRIPE_CREDIT_PRICE_1/5/10/25/50).
 * Update both together. These are display-only; checkout uses the Stripe IDs.
 *
 * 2026-06-09 — 50-credit bundle re-priced from $1,600 ($32/scan) to $1,500
 * ($30/scan, Save 40%). REQUIRED FOLLOW-UP: re-point STRIPE_CREDIT_PRICE_50
 * to a new Stripe price object of $1,500.00 USD before this deploy reaches
 * production. The Go API comment at apps/api/internal/config/config.go:43
 * is updated to document the expected new amount; the env value itself must
 * be rotated by ops. Until rotated, checkout will charge $1,600 while the
 * marketing surface displays $1,500.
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

/**
 * Annual-prepay discount applied to month-billed list prices when the user
 * picks the "Annual" period in the BillingToggle (Task 5.8). 20% off matches
 * the credit-bundle 20%-off tier and the marketing copy "save 20%".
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
  { size: 1, price: 50, label: "1 credit", perScan: "$50.00", discount: null },
  { size: 5, price: 200, label: "5 credits", perScan: "$40.00", discount: "Save 20%" },
  { size: 10, price: 400, label: "10 credits", perScan: "$40.00", discount: "Save 20%" },
  { size: 25, price: 800, label: "25 credits", perScan: "$32.00", discount: "Save 36%" },
  { size: 50, price: 1500, label: "50 credits", perScan: "$30.00", discount: "Save 40%" },
] as const;
