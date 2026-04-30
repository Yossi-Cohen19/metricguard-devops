import { NextResponse } from "next/server";

const API_URL = process.env.NEXT_PUBLIC_API_URL || process.env.METRICGUARD_API_URL || "https://api.metricguard.io";

async function getLicenseKey(): Promise<string | null> {
  try {
    const { getOrgLicenseKey } = await import("@/lib/api");
    return await getOrgLicenseKey();
  } catch {
    return null;
  }
}

export async function POST() {
  try {
    const licenseKey = await getLicenseKey();
    if (!licenseKey) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const res = await fetch(`${API_URL}/api/v1/license/regenerate`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-License-Key": licenseKey,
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
    return NextResponse.json(data);
  } catch {
    return NextResponse.json({ error: "Failed to reach licensing API" }, { status: 502 });
  }
}
