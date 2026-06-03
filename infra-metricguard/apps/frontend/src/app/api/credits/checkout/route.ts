import { NextRequest, NextResponse } from "next/server";

const API_URL = process.env.NEXT_PUBLIC_API_URL || process.env.METRICGUARD_API_URL || "https://api.metricguard.io";

async function getLicenseKey(): Promise<string | null> {
  try {
    const { getOrgLicenseKey } = await import("@/lib/api-server");
    return await getOrgLicenseKey();
  } catch (err) {
    console.warn("[credits/checkout] Failed to get org license key:", err);
    return null;
  }
}

export async function POST(req: NextRequest) {
  const licenseKey = await getLicenseKey();
  if (!licenseKey) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // rank=68: object-shape guard before forwarding. Upstream Go API
  // does deeper validation; this stops a non-JSON payload or a primitive
  // (string/number) body from being JSON.stringify'd and forwarded as
  // garbage.
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'invalid_body' }, { status: 400 });
  }
  if (typeof body !== 'object' || body === null) {
    return NextResponse.json({ error: 'invalid_body' }, { status: 400 });
  }

  const resp = await fetch(`${API_URL}/api/v1/billing/credits/checkout`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-License-Key": licenseKey,
    },
    body: JSON.stringify(body),
  });

  let data: unknown;
  const contentType = resp.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    data = await resp.json();
  } else {
    data = { error: await resp.text() };
  }
  return NextResponse.json(data, { status: resp.status });
}
