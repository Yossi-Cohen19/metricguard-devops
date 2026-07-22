import { NextResponse } from "next/server";

import { proxyAdminMutation } from "@/lib/admin-proxy";
import { isSafeCouponCode } from "@/lib/coupon-code";

export async function POST(
  req: Request,
  { params }: { params: Promise<{ code: string }> },
) {
  const { code } = await params;
  if (!isSafeCouponCode(code)) {
    return NextResponse.json({ error: "invalid coupon code" }, { status: 400 });
  }
  const body = await req.json().catch(() => ({}));
  return proxyAdminMutation(
    `/api/v1/admin/coupons/${encodeURIComponent(code)}/set-active`,
    body,
  );
}
