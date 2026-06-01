import { NextResponse } from "next/server";

const API_URL =
  process.env.NEXT_PUBLIC_API_URL ||
  process.env.METRICGUARD_API_URL ||
  "https://api.metricguard.io";

const MAX_BATCH = 100;

async function getLicenseKey(): Promise<string | null> {
  try {
    const { getOrgLicenseKey } = await import("@/lib/api-server");
    return await getOrgLicenseKey();
  } catch {
    return null;
  }
}

export async function POST(request: Request) {
  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid json body" }, { status: 400 });
  }

  const finding_ids = (payload as { finding_ids?: unknown })?.finding_ids;

  if (!Array.isArray(finding_ids) || finding_ids.length === 0) {
    return NextResponse.json(
      { error: "finding_ids must be a non-empty array" },
      { status: 400 },
    );
  }

  if (finding_ids.length > MAX_BATCH) {
    return NextResponse.json(
      { error: `finding_ids may not exceed ${MAX_BATCH} items` },
      { status: 400 },
    );
  }

  if (!finding_ids.every((id) => typeof id === "string")) {
    return NextResponse.json(
      { error: "finding_ids must contain only strings" },
      { status: 400 },
    );
  }

  const licenseKey = await getLicenseKey();
  if (!licenseKey) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const res = await fetch(`${API_URL}/api/v1/findings/jira/epic`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-License-Key": licenseKey,
      },
      body: JSON.stringify({ finding_ids }),
    });

    const text = await res.text();
    try {
      const data = text ? JSON.parse(text) : {};
      return NextResponse.json(data, { status: res.status });
    } catch {
      return NextResponse.json(
        { error: `Upstream returned non-JSON body (status ${res.status})` },
        { status: res.status },
      );
    }
  } catch {
    return NextResponse.json({ error: "Failed to reach API" }, { status: 502 });
  }
}
