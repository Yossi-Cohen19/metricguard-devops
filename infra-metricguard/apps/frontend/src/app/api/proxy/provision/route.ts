import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";

const API_URL =
  process.env.NEXT_PUBLIC_API_URL ||
  process.env.METRICGUARD_API_URL ||
  "https://api.metricguard.io";

// Shared secret between this Next.js server-side proxy and the Go API.
// Kept in MG_INTERNAL_PROVISION_TOKEN on both sides; never exposed to
// the browser. The public /orgs/provision endpoint now requires a real
// Svix signature, so the frontend proxy hits a separate authenticated
// path (G3-04).
const INTERNAL_TOKEN = process.env.MG_INTERNAL_PROVISION_TOKEN;

/**
 * Fallback provisioning trigger. If the Clerk webhook didn't fire (or
 * failed), this lets the frontend ensure the org has a license key.
 * The backend endpoint is idempotent — calling it twice is safe.
 *
 * Authentication chain:
 *   1. Clerk session verified server-side via auth() — ensures the
 *      caller is a real signed-in user with an orgId we trust.
 *   2. Shared MG_INTERNAL_PROVISION_TOKEN proves to the API that this
 *      call is from the frontend proxy and not a forged curl from the
 *      internet (the public path is Svix-signed only).
 */
export async function POST() {
  try {
    const { orgId } = await auth();
    if (!orgId) {
      return NextResponse.json({ error: "No organization context" }, { status: 401 });
    }

    if (!INTERNAL_TOKEN) {
      // Misconfigured deploy — refuse rather than silently degrading.
      return NextResponse.json(
        { error: "self-provision disabled (internal token unset)" },
        { status: 500 },
      );
    }

    const res = await fetch(`${API_URL}/api/v1/orgs/self-provision`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Internal-Provision-Token": INTERNAL_TOKEN,
      },
      body: JSON.stringify({ org_id: orgId }),
    });

    const data: unknown = await res.json();
    if (data && typeof data === "object" && !Array.isArray(data)) {
      const sanitized = { ...(data as Record<string, unknown>) };
      if ("license_key" in sanitized) {
        delete sanitized.license_key;
        sanitized.license_key_provisioned = true;
      }
      return NextResponse.json(sanitized, { status: res.status });
    }
    return NextResponse.json(data, { status: res.status });
  } catch {
    return NextResponse.json({ error: "provisioning failed" }, { status: 500 });
  }
}
