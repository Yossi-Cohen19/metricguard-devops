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

// rank=54: split the Clerk fetch into an ok-or-fail discriminated result
// so unstable_cache only memoizes successful reads. A transient !res.ok
// or thrown fetch (DNS blip, Clerk 5xx) used to be cached as null for
// the full 60s revalidate window — every caller for the next minute then
// saw "no license key" even after Clerk recovered. Returning the typed
// failure shape from fetchOrNull lets the outer getOrgLicenseKey skip the
// unstable_cache wrap on failure so the next caller retries Clerk
// immediately.
type ClerkLicenseFetchResult =
  | { ok: true; key: string | null }
  | { ok: false };

const fetchLicenseKeyFromClerkOrNull = async (
  orgId: string,
): Promise<ClerkLicenseFetchResult> => {
  try {
    const clerkApiKey = process.env.CLERK_SECRET_KEY;
    const res = await fetch(`https://api.clerk.com/v1/organizations/${orgId}`, {
      headers: { Authorization: `Bearer ${clerkApiKey}` },
      cache: "no-store",
    });
    if (!res.ok) {
      // eslint-disable-next-line no-console
      console.error("clerk_metadata_fetch_failed", { orgId, status: res.status });
      return { ok: false };
    }
    const org = await res.json();
    return { ok: true, key: org.public_metadata?.metricguard_license_key || null };
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error("clerk_metadata_fetch_threw", { orgId, message: (e as Error)?.message });
    return { ok: false };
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
 *
 * rank=54: only cache the ok branch so transient failures don't poison
 * the 60s window. Failure returns null AND bypasses the cache so the
 * next caller hits Clerk immediately.
 */
export async function getOrgLicenseKey(): Promise<string | null> {
  const { orgId } = await auth();
  if (!orgId) return null;

  const cached = unstable_cache(
    async () => {
      const result = await fetchLicenseKeyFromClerkOrNull(orgId);
      return result;
    },
    [`org-license-key`, orgId],
    { tags: [LICENSE_KEY_CACHE_TAG(orgId)], revalidate: 60 },
  );
  const wrapped = await cached();
  if (!wrapped.ok) {
    // Transient — bypass the just-cached entry so the next caller
    // retries Clerk. Clerk's own metadata writes will revalidateTag()
    // the entry on the next successful write.
    revalidateTag(LICENSE_KEY_CACHE_TAG(orgId));
    return null;
  }
  return wrapped.key;
}

export function invalidateOrgLicenseKey(orgId: string): void {
  revalidateTag(LICENSE_KEY_CACHE_TAG(orgId));
}
