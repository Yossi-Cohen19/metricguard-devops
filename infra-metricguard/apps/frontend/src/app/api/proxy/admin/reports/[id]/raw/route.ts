import { NextResponse } from "next/server";

import { getAdminUserId } from "@/lib/admin-auth";
import { adminApiHeaders } from "@/lib/admin-headers";

const API_URL =
  process.env.NEXT_PUBLIC_API_URL ||
  process.env.METRICGUARD_API_URL ||
  "https://api.metricguard.io";

/**
 * Server-side proxy for admin Raw SARIF downloads.
 *
 * The backend admin report route is guarded by `X-Admin-User-ID`, which a
 * plain browser link cannot attach — a direct `<a href={apiBase}/...>` 403s
 * (Sprint D1 / frontend audit Issue 5). This route re-checks the admin gate
 * server-side, injects the admin header, and streams the SARIF back so a normal
 * admin UI click works while a non-admin gets 403 and never reaches the API.
 */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const userId = await getAdminUserId();
  if (!userId) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const { id } = await params;
  // Reject anything that isn't a bare report id (defense-in-depth against
  // path traversal into other admin routes).
  if (!/^[A-Za-z0-9_-]+$/.test(id)) {
    return NextResponse.json({ error: "invalid report id" }, { status: 400 });
  }

  let upstream: Response;
  try {
    upstream = await fetch(`${API_URL}/api/v1/admin/reports/${id}/raw`, {
      headers: adminApiHeaders(userId),
      cache: "no-store",
    });
  } catch {
    return NextResponse.json(
      { error: "Failed to reach reports API" },
      { status: 502 },
    );
  }

  if (!upstream.ok) {
    return NextResponse.json(
      { error: `Upstream error: ${upstream.status}` },
      { status: upstream.status },
    );
  }

  const body = await upstream.text();
  return new NextResponse(body, {
    status: 200,
    headers: {
      "Content-Type":
        upstream.headers.get("content-type") || "application/json",
      "Content-Disposition": `attachment; filename="report-${id}.sarif.json"`,
      "Cache-Control": "no-store",
    },
  });
}
