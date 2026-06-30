import { DashboardLayoutShell } from "./_layout-shell.client";
import { getOrgLicenseKey } from "@/lib/api-server";
import { readDemoModeCookie } from "@/lib/demo-mode/actions";
import { displayTierForLicense, type Tier } from "@/lib/license/tier";

const API_URL =
  process.env.NEXT_PUBLIC_API_URL ||
  process.env.METRICGUARD_API_URL ||
  "https://api.metricguard.io";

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

// Plan 4 Phase 3 Inc 6 Task 6.14 (GAP 14) — read the Demo Mode cookie
// server-side and hand it to the client shell so the header switch hydrates
// with the correct state (no flash of wrong-state).
export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const [demoMode, initialTier] = await Promise.all([
    readDemoModeCookie(),
    readInitialLicenseTier(),
  ]);
  return (
    <DashboardLayoutShell demoMode={demoMode} initialTier={initialTier}>
      {children}
    </DashboardLayoutShell>
  );
}
