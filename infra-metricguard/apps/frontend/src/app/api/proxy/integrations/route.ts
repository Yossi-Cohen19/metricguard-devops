import { NextResponse } from "next/server";

const API_URL = process.env.METRICGUARD_API_URL || "http://api.metricguard.local";

async function getLicenseKey(): Promise<string | null> {
  try {
    const { getOrgLicenseKey } = await import("@/lib/api");
    return await getOrgLicenseKey();
  } catch {
    // Fallback for local dev or when Clerk is not configured
    return process.env.MG_LICENSE_KEY || null;
  }
}

export async function GET() {
  try {
    const licenseKey = await getLicenseKey();
    if (!licenseKey) {
      return NextResponse.json(
        { error: "No license key available" },
        { status: 401 }
      );
    }

    const res = await fetch(`${API_URL}/api/v1/integrations`, {
      headers: {
        "Content-Type": "application/json",
        "X-License-Key": licenseKey,
      },
      cache: "no-store",
    });

    // Forward the exact status code from the backend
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

    const text = await res.text();
    try {
      const data = JSON.parse(text);
      return NextResponse.json(data);
    } catch {
      return NextResponse.json(
        { error: "Invalid response from API" },
        { status: 502 }
      );
    }
  } catch (err) {
    return NextResponse.json(
      { error: "Failed to reach API" },
      { status: 502 }
    );
  }
}
