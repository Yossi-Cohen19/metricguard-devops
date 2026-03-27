import { NextResponse } from "next/server";

const API_URL = process.env.METRICGUARD_API_URL || "http://api.metricguard.local";

async function getLicenseKey(): Promise<string | null> {
  try {
    const { getOrgLicenseKey } = await import("@/lib/api");
    return await getOrgLicenseKey();
  } catch {
    return process.env.MG_LICENSE_KEY || null;
  }
}

export async function POST() {
  try {
    const licenseKey = await getLicenseKey();
    if (!licenseKey) {
      return NextResponse.json(
        { error: "No license key available" },
        { status: 401 }
      );
    }

    const res = await fetch(`${API_URL}/api/v1/billing/checkout`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-License-Key": licenseKey,
      },
    });

    if (!res.ok) {
      const errorBody = await res.text().catch(() => "");
      try {
        return NextResponse.json(JSON.parse(errorBody), { status: res.status });
      } catch {
        return NextResponse.json(
          { error: `Upstream error: ${res.status}` },
          { status: res.status }
        );
      }
    }

    const data = await res.json();
    return NextResponse.json(data);
  } catch {
    return NextResponse.json(
      { error: "Failed to reach billing API" },
      { status: 502 }
    );
  }
}
