import { NextRequest, NextResponse } from "next/server";

import { metricguardApiUrl } from "@/lib/api-url";
import { safeAuth } from "@/lib/auth-helper";
import { hasPermission } from "@/lib/roles";

const API_URL = metricguardApiUrl();
const MAX_PROXY_BODY_BYTES = 4 * 1024;

async function getLicenseKey(): Promise<string | null> {
  try {
    const { getOrgLicenseKey } = await import("@/lib/api-server");
    return await getOrgLicenseKey();
  } catch {
    return null;
  }
}

async function readBoundedJsonBody(request: NextRequest): Promise<string | NextResponse> {
  const contentLength = request.headers.get("content-length");
  if (contentLength && Number(contentLength) > MAX_PROXY_BODY_BYTES) {
    return NextResponse.json({ error: "request body too large" }, { status: 413 });
  }

  const bodyText = await request.text();
  if (new TextEncoder().encode(bodyText).length > MAX_PROXY_BODY_BYTES) {
    return NextResponse.json({ error: "request body too large" }, { status: 413 });
  }
  try {
    JSON.parse(bodyText);
  } catch {
    return NextResponse.json({ error: "invalid request body" }, { status: 400 });
  }
  return bodyText;
}

async function forwardJson(res: Response): Promise<NextResponse> {
  const text = await res.text();
  try {
    return NextResponse.json(JSON.parse(text), { status: res.status });
  } catch {
    return NextResponse.json({ error: `Upstream error: ${res.status}` }, { status: res.status });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const auth = await safeAuth();
    if (!auth?.orgRole || !hasPermission(auth.orgRole, "settings:manage")) {
      return NextResponse.json({ error: "forbidden" }, { status: 403 });
    }

    const licenseKey = await getLicenseKey();
    if (!licenseKey) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await readBoundedJsonBody(request);
    if (body instanceof NextResponse) {
      return body;
    }

    const internalToken = process.env.MG_INTERNAL_PROVISION_TOKEN;
    const res = await fetch(`${API_URL}/api/v1/policies/results`, {
      method: "DELETE",
      headers: {
        "Content-Type": "application/json",
        "X-License-Key": licenseKey,
        ...(internalToken ? { "X-Internal-Provision-Token": internalToken } : {}),
        ...(auth.userId ? { "X-MG-Actor-User-ID": auth.userId } : {}),
      },
      body,
      cache: "no-store",
    });
    return forwardJson(res);
  } catch {
    return NextResponse.json({ error: "Failed to reach API" }, { status: 502 });
  }
}
