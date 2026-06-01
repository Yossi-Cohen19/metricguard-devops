import { NextResponse } from "next/server";

import { safeAuth } from "@/lib/auth-helper";
import { hasPermission } from "@/lib/roles";

/**
 * Lightweight endpoint for the LicenseKeyManager to check if the license key
 * is available in Clerk org metadata. Used to handle Clerk JWT staleness
 * after initial org provisioning.
 *
 * The raw license key is an API credential, so it is only returned to callers
 * with the `license:manage` permission (org admins). Viewers receive a 403 and
 * never see the key (Sprint D1 / frontend audit Issue 3).
 */
export async function GET() {
  const { orgRole } = await safeAuth();
  if (!orgRole || !hasPermission(orgRole, "license:manage")) {
    return NextResponse.json(
      { license_key: null, error: "forbidden" },
      { status: 403 },
    );
  }
  try {
    const { getOrgLicenseKey } = await import("@/lib/api-server");
    const licenseKey = await getOrgLicenseKey();
    return NextResponse.json({ license_key: licenseKey });
  } catch {
    return NextResponse.json({ license_key: null });
  }
}
