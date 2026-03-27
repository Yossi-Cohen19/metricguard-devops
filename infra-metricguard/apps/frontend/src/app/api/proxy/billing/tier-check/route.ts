import { NextResponse } from "next/server";

/**
 * Lightweight endpoint for BillingSection to poll for tier updates
 * after Stripe checkout completes. Reads fresh data from Clerk org
 * metadata (bypasses any JWT caching).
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
    return NextResponse.json({
      tier: org.public_metadata?.tier || "free",
      stripe_customer_id: org.public_metadata?.stripe_customer_id || null,
    });
  } catch {
    return NextResponse.json({ tier: "free", stripe_customer_id: null });
  }
}
