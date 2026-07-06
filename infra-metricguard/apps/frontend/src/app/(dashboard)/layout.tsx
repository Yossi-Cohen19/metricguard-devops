import { DashboardLayoutShell } from "./_layout-shell.client";
import { getOrgLicenseKey } from "@/lib/api-server";
import { metricguardApiUrl } from "@/lib/api-url";
import { displayTierForLicense, type Tier } from "@/lib/license/tier";

const API_URL = metricguardApiUrl();

async function readInitialLicenseTier(): Promise<Tier | null> {
  const licenseKey = await getOrgLicenseKey();
  if (!licenseKey) return null;

  try {
    const res = await fetch(`${API_URL}/api/v1/license/info`, {
      headers: { "X-License-Key": licenseKey },
      cache: "no-store",
    });
    if (res.ok) {
      const info = await res.json();
      return displayTierForLicense(info.tier, true);
    }
  } catch {
    // Keep the dashboard usable if the API is briefly unavailable.
  }

  return null;
}

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const initialTier = await readInitialLicenseTier();
  return (
    <DashboardLayoutShell initialTier={initialTier}>
      {children}
    </DashboardLayoutShell>
  );
}
