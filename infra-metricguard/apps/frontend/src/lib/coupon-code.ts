/**
 * Coupon codes are letters, digits, '-' and '_' only, 3-64 characters — the
 * same shape the API enforces (`validateCouponCode` in admin_mutations.go).
 * Mirrored here so the `[code]` proxy segment can reject a path-traversing or
 * unbounded value before it ever reaches the admin mutation forwarder,
 * matching how `isSafeOrgId` guards the `[orgId]` routes.
 */
export function isSafeCouponCode(code: string): boolean {
  return /^[A-Za-z0-9_-]{3,64}$/.test(code);
}
