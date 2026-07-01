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
// so unstable_cache only memoizes successful license-key reads. A transient
// !res.ok, thrown fetch, or missing private metadata key must not be cached
// as null for the full 60s revalidate window — every caller for the next
// minute would otherwise see "no license key" even after provisioning or
// metadata recovery completes.
type ClerkLicenseFetchResult =
  | { ok: true; key: string }
  | { ok: false };

class LicenseKeyUnavailableError extends Error {
  constructor() {
    super("license_key_unavailable");
  }
}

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
    const key = org.private_metadata?.metricguard_license_key;
    if (typeof key !== "string" || key.length === 0) {
      return { ok: false };
    }
    return { ok: true, key };
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error("clerk_metadata_fetch_threw", { orgId, message: (e as Error)?.message });
    return { ok: false };
  }
};

/**
 * Get the organisation's license key from Clerk private org metadata.
 * Set by backend provisioning / billing sync and cached for 60 s per orgId
 * via Next.js unstable_cache;
 * the regenerate flow calls invalidateOrgLicenseKey(orgId) to force the
 * next read to bypass the cache.
 *
 * Returns null (never throws) so RSC callers can branch on the no-key
 * case without try/catch — the declared `Promise<string | null>` return
 * type is the contract. Throwing here previously bubbled to
 * (dashboard)/error.tsx for users without an org context.
 *
 * rank=54/Phase 2: only cache the ok-with-key branch so transient failures
 * and not-yet-provisioned metadata don't poison the 60s window. Failure
 * returns null and invalidates the tag so the next caller retries Clerk.
 */
export async function getOrgLicenseKey(): Promise<string | null> {
  const clerkKey = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;
  const isClerkConfigured = !!clerkKey && clerkKey.startsWith("pk_") && clerkKey.length > 20;
  if (!isClerkConfigured) {
    return null;
  }

  const { orgId } = await auth();
  if (!orgId) return null;

  const cached = unstable_cache(
    async () => {
      const result = await fetchLicenseKeyFromClerkOrNull(orgId);
      if (!result.ok) {
        throw new LicenseKeyUnavailableError();
      }
      return result.key;
    },
    [`org-license-key`, orgId],
    { tags: [LICENSE_KEY_CACHE_TAG(orgId)], revalidate: 60 },
  );
  try {
    return await cached();
  } catch {
    // Transient or not-yet-provisioned — keep the next request fresh.
    revalidateTag(LICENSE_KEY_CACHE_TAG(orgId));
    return null;
  }
}

export function invalidateOrgLicenseKey(orgId: string): void {
  revalidateTag(LICENSE_KEY_CACHE_TAG(orgId));
}
