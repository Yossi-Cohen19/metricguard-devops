import { proxyAdminMutation } from "@/lib/admin-proxy";

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  return proxyAdminMutation(`/api/v1/admin/coupons`, body);
}
