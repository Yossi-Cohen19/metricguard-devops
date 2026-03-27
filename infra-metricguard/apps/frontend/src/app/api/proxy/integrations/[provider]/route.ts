import { NextRequest, NextResponse } from "next/server";

const API_URL = process.env.METRICGUARD_API_URL || "http://api.metricguard.local";

async function getLicenseKey(): Promise<string | null> {
  try {
    const { getOrgLicenseKey } = await import("@/lib/api");
    return await getOrgLicenseKey();
  } catch {
    return process.env.MG_LICENSE_KEY || null;
  }
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ provider: string }> }
) {
  try {
    const licenseKey = await getLicenseKey();
    if (!licenseKey) {
      return NextResponse.json(
        { error: "No license key available" },
        { status: 401 }
      );
    }

    const { provider } = await params;
    const body = await request.json();

    const res = await fetch(`${API_URL}/api/v1/integrations/${provider}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "X-License-Key": licenseKey,
      },
      body: JSON.stringify(body),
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
      return NextResponse.json(JSON.parse(text));
    } catch {
      return NextResponse.json(
        { error: "Invalid response from API" },
        { status: 502 }
      );
    }
  } catch {
    return NextResponse.json(
      { error: "Failed to reach API" },
      { status: 502 }
    );
  }
}
