import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";

const API_URL = process.env.NEXT_PUBLIC_API_URL || process.env.METRICGUARD_API_URL || "https://api.metricguard.io";

/**
 * Fallback provisioning trigger. If the Clerk webhook didn't fire (or failed),
 * this lets the frontend ensure the org has a license key.
 * The backend endpoint is idempotent — calling it twice is safe.
 */
export async function POST() {
  try {
    const { orgId } = await auth();
    if (!orgId) {
      return NextResponse.json({ error: "No organization context" }, { status: 401 });
    }

    const res = await fetch(`${API_URL}/api/v1/orgs/provision`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ org_id: orgId }),
    });

    const data = await res.json();
    return NextResponse.json(data, { status: res.status });
  } catch {
    return NextResponse.json({ error: "provisioning failed" }, { status: 500 });
  }
}
