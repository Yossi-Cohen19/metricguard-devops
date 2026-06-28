import { NextResponse } from "next/server";

import { isSafeOrgId, proxyAdminMutation } from "@/lib/admin-proxy";

export async function POST(
  req: Request,
  { params }: { params: Promise<{ orgId: string }> },
) {
  const { orgId } = await params;
  if (!isSafeOrgId(orgId)) {
    return NextResponse.json({ error: "invalid org id" }, { status: 400 });
  }
  const body = await req.json().catch(() => ({}));
  return proxyAdminMutation(
    `/api/v1/admin/orgs/${encodeURIComponent(orgId)}/adjust-credits`,
    body,
  );
}
