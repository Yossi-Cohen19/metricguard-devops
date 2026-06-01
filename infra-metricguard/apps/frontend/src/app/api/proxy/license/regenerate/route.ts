import { NextResponse } from "next/server";

import { safeAuth } from "@/lib/auth-helper";
import { hasPermission } from "@/lib/roles";

const API_URL = process.env.NEXT_PUBLIC_API_URL || process.env.METRICGUARD_API_URL || "https://api.metricguard.io";

async function getLicenseContext(): Promise<{ licenseKey: string; orgId: string } | null> {
  try {
    const { auth } = await import("@clerk/nextjs/server");
    const { getOrgLicenseKey } = await import("@/lib/api-server");
    const session = await auth();
    if (!session.orgId) return null;
    const licenseKey = await getOrgLicenseKey();
    if (!licenseKey) return null;
    return { licenseKey, orgId: session.orgId };
  } catch {
    return null;
  }
}

export async function POST() {
  try {
    // Rotating returns a fresh raw license key — restrict to license:manage
    // (org admins). Viewers must not be able to rotate or receive the key.
    const { orgRole } = await safeAuth();
    if (!orgRole || !hasPermission(orgRole, "license:manage")) {
      return NextResponse.json({ error: "forbidden" }, { status: 403 });
    }

    const ctx = await getLicenseContext();
    if (!ctx) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const res = await fetch(`${API_URL}/api/v1/license/regenerate`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-License-Key": ctx.licenseKey,
      },
      // No body required — server identifies the org from the key.
      body: "{}",
      cache: "no-store",
    });

    if (!res.ok) {
      const text = await res.text().catch(() => "");
      try {
        return NextResponse.json(JSON.parse(text), { status: res.status });
      } catch {
        return NextResponse.json({ error: `Upstream error: ${res.status}` }, { status: res.status });
      }
    }

    const data = await res.json();
    // Invalidate the per-org license-key cache so the next Server
    // Component render picks up the rotated key instead of serving the
    // 60-second-stale value.
    try {
      const { invalidateOrgLicenseKey } = await import("@/lib/api-server");
      invalidateOrgLicenseKey(ctx.orgId);
    } catch {
      // Non-fatal: the cache will expire on its own within 60 s.
    }
    return NextResponse.json(data);
  } catch {
    return NextResponse.json({ error: "Failed to reach licensing API" }, { status: 502 });
  }
}
