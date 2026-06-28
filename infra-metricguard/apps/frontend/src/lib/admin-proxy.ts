import { NextResponse } from "next/server";

import { getAdminUserId } from "@/lib/admin-auth";
import { adminApiHeaders } from "@/lib/admin-headers";

const API_URL =
  process.env.NEXT_PUBLIC_API_URL ||
  process.env.METRICGUARD_API_URL ||
  "https://api.metricguard.io";

/**
 * Server-side forwarder for founder admin MUTATIONS (Phase 5 Batch D).
 *
 * Re-checks the founder gate (`getAdminUserId`) server-side and injects the
 * admin headers (X-Admin-User-ID + the server-only X-Admin-Secret via
 * `adminApiHeaders`) so a non-founder — or a direct browser POST without the
 * proxy — never reaches the AdminGuard-gated mutation endpoint. Passes the
 * upstream status + JSON straight through so the client sees 200/400/404/409/etc.
 */
export async function proxyAdminMutation(
  apiPath: string,
  body: unknown,
): Promise<NextResponse> {
  const userId = await getAdminUserId();
  if (!userId) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  let upstream: Response;
  try {
    upstream = await fetch(`${API_URL}${apiPath}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...adminApiHeaders(userId) },
      body: JSON.stringify(body ?? {}),
      cache: "no-store",
    });
  } catch {
    return NextResponse.json(
      { error: "Failed to reach admin API" },
      { status: 502 },
    );
  }

  const text = await upstream.text();
  let data: unknown = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: text || `Upstream error ${upstream.status}` };
  }
  return NextResponse.json(data, { status: upstream.status });
}

// Rejects anything that isn't a bare org id (defense-in-depth against path
// traversal into other admin routes via the [orgId] segment).
export function isSafeOrgId(orgId: string): boolean {
  return /^[A-Za-z0-9_-]+$/.test(orgId);
}
