import { NextRequest, NextResponse } from "next/server";

const API_URL =
  process.env.NEXT_PUBLIC_API_URL ||
  process.env.METRICGUARD_API_URL ||
  "https://api.metricguard.io";

async function getLicenseKey(): Promise<string | null> {
  try {
    const { getOrgLicenseKey } = await import("@/lib/api-server");
    return await getOrgLicenseKey();
  } catch {
    return null;
  }
}

export async function POST(request: NextRequest) {
  try {
    const licenseKey = await getLicenseKey();
    if (!licenseKey) {
      return NextResponse.json(
        { error: "Unauthorized", message: "Sign in first to redeem coupons." },
        { status: 401 },
      );
    }

    const body = await request.text();
    const res = await fetch(`${API_URL}/api/v1/coupons/redeem`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-License-Key": licenseKey,
      },
      body,
      cache: "no-store",
    });

    const text = await res.text();
    try {
      return NextResponse.json(JSON.parse(text), { status: res.status });
    } catch {
      return NextResponse.json(
        { error: "Invalid response from API" },
        { status: res.status || 502 },
      );
    }
  } catch {
    return NextResponse.json(
      { error: "Failed to reach MetricGuard" },
      { status: 502 },
    );
  }
}
