import { NextResponse } from "next/server";

/**
 * Lightweight endpoint for the LicenseKeyManager to check if the license key
 * is available in Clerk org metadata. Used to handle Clerk JWT staleness
 * after initial org provisioning.
 */
export async function GET() {
  try {
    const { getOrgLicenseKey } = await import("@/lib/api");
    const licenseKey = await getOrgLicenseKey();
    return NextResponse.json({ license_key: licenseKey });
  } catch {
    return NextResponse.json({ license_key: null });
  }
}
