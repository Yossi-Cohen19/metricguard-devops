import { NextRequest, NextResponse } from "next/server";

import { metricguardApiUrl } from "@/lib/api-url";
import { safeAuth } from "@/lib/auth-helper";
import { hasPermission } from "@/lib/roles";

const API_URL = metricguardApiUrl();
const MAX_PROXY_BODY_BYTES = 16 * 1024;

async function getLicenseKey(): Promise<string | null> {
  try {
    const { getOrgLicenseKey } = await import("@/lib/api-server");
    return await getOrgLicenseKey();
  } catch {
    return null;
  }
}

async function readBoundedJsonBody(request: NextRequest): Promise<{ bodyText: string } | NextResponse> {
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
  return { bodyText };
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ provider: string }> }
) {
  try {
    const { orgRole, userId } = await safeAuth();
    if (!orgRole || !hasPermission(orgRole, "settings:manage")) {
      return NextResponse.json({ error: "forbidden" }, { status: 403 });
    }

    const licenseKey = await getLicenseKey();
    if (!licenseKey) {
      return NextResponse.json(
        { error: "Unauthorized" },
        { status: 401 }
      );
    }

    const { provider } = await params;
    const parsedBody = await readBoundedJsonBody(request);
    if (parsedBody instanceof NextResponse) {
      return parsedBody;
    }
    const internalToken = process.env.MG_INTERNAL_PROVISION_TOKEN;

    const res = await fetch(`${API_URL}/api/v1/integrations/${provider}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "X-License-Key": licenseKey,
        ...(internalToken ? { "X-Internal-Provision-Token": internalToken } : {}),
        // integrationAuditActor (apps/api/.../integrations.go:704) reads this
        // header and falls back to "dashboard" when it is absent, so without
        // it every integration audit row loses the Clerk user who made the
        // change. Same contract as proxy/org/settings/route.ts.
        ...(userId ? { "X-MG-Actor-User-ID": userId } : {}),
      },
      body: parsedBody.bodyText,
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
