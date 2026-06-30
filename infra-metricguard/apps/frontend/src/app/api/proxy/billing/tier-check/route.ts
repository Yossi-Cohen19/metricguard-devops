import { NextResponse } from "next/server";
import { displayTierForLicense } from "@/lib/license/tier";

function apiBaseUrl(): string {
  return (
    process.env.NEXT_PUBLIC_API_URL ||
    process.env.METRICGUARD_API_URL ||
    "https://api.metricguard.io"
  );
}

/**
 * Lightweight endpoint for BillingSection to poll for tier updates
 * after Stripe checkout completes. Reads fresh Clerk org metadata, then
 * resolves the tier through the license API when a key is present so stale
 * Clerk metadata cannot downgrade a paid org to "free" in the UI.
 */
export async function GET() {
  try {
    const { auth } = await import("@clerk/nextjs/server");
    const session = await auth();
    if (!session.orgId) {
      return NextResponse.json({ tier: "free", stripe_customer_id: null });
    }

    const clerkApiKey = process.env.CLERK_SECRET_KEY;
    const res = await fetch(
      `https://api.clerk.com/v1/organizations/${session.orgId}`,
      {
        headers: { Authorization: `Bearer ${clerkApiKey}` },
        cache: "no-store",
      }
    );

    if (!res.ok) {
      return NextResponse.json({ tier: "free", stripe_customer_id: null });
    }

    const org = await res.json();
    const publicMetadata = org.public_metadata ?? {};
    const privateMetadata = org.private_metadata ?? {};
    const licenseKey = privateMetadata.metricguard_license_key;
    const hasLicense = typeof licenseKey === "string" && licenseKey.length > 0;
    let tier = displayTierForLicense(publicMetadata.tier || "free", hasLicense);

    if (hasLicense) {
      try {
        const infoRes = await fetch(`${apiBaseUrl()}/api/v1/license/info`, {
          headers: { "X-License-Key": licenseKey },
          cache: "no-store",
        });
        if (infoRes.ok) {
          const info = await infoRes.json();
          if (typeof info.tier === "string" && info.tier.length > 0) {
            tier = displayTierForLicense(info.tier, true);
          }
        }
      } catch {
        // Clerk metadata remains the fallback if the licensing API is unavailable.
      }
    }

    return NextResponse.json({
      tier,
      stripe_customer_id: publicMetadata.stripe_customer_id || null,
    });
  } catch {
    return NextResponse.json({ tier: "free", stripe_customer_id: null });
  }
}
