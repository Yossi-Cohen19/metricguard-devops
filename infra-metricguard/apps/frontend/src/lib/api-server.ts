// ============================================================================
// Server-only API helpers.
//
// This file extracts the functions that depend on next/cache + Clerk's
// server SDK so that @/lib/api stays client-safe (Next 15 forbids
// importing revalidateTag transitively from a 'use client' component).
//
// Server callers — Route Handlers, RSC pages, Server Actions — import
// from here. Client components MUST NOT import from this file.
// ============================================================================

import { auth } from "@clerk/nextjs/server";
import { unstable_cache, revalidateTag } from "next/cache";

export const LICENSE_KEY_CACHE_TAG = (orgId: string) => `license-key:${orgId}`;

const fetchLicenseKeyFromClerk = async (orgId: string): Promise<string | null> => {
  try {
    const clerkApiKey = process.env.CLERK_SECRET_KEY;
    const res = await fetch(`https://api.clerk.com/v1/organizations/${orgId}`, {
      headers: { Authorization: `Bearer ${clerkApiKey}` },
      cache: "no-store",
    });
    if (!res.ok) return null;
    const org = await res.json();
    return org.public_metadata?.metricguard_license_key || null;
  } catch {
    return null;
  }
};

/**
 * Get the organisation's license key from Clerk org metadata.
 * Set by an Admin in the Settings page and stored in Clerk's organisation
 * publicMetadata. Cached for 60 s per orgId via Next.js unstable_cache;
 * the regenerate flow calls invalidateOrgLicenseKey(orgId) to force the
 * next read to bypass the cache.
 *
 * Returns null (never throws) so RSC callers can branch on the no-key
 * case without try/catch — the declared `Promise<string | null>` return
 * type is the contract. Throwing here previously bubbled to
 * (dashboard)/error.tsx for users without an org context.
 */
export async function getOrgLicenseKey(): Promise<string | null> {
  const { orgId } = await auth();
  if (!orgId) return null;

  const cached = unstable_cache(
    async () => fetchLicenseKeyFromClerk(orgId),
    [`org-license-key`, orgId],
    { tags: [LICENSE_KEY_CACHE_TAG(orgId)], revalidate: 60 },
  );
  return cached();
}

export function invalidateOrgLicenseKey(orgId: string): void {
  revalidateTag(LICENSE_KEY_CACHE_TAG(orgId));
}
