export const dynamic = "force-dynamic";

import { hasPermission } from "@/lib/roles";
import { safeAuth } from "@/lib/auth-helper";
import { LicenseKeyManager } from "@/components/dashboard/license-key-manager";
import { BillingSection } from "@/components/dashboard/billing-section";
import { IntegrationsSection } from "@/components/dashboard/integrations-section";

export default async function SettingsPage() {
  const { orgRole, orgId } = await safeAuth();
  const isAdmin = orgRole ? hasPermission(orgRole, "license:manage") : false;

  // Fetch org metadata from Clerk (license key + cached tier) server-side
  let licenseKey: string | null = null;
  let tier: string = "free";
  let stripeCustomerId: string | null = null;
  try {
    const { auth } = await import("@clerk/nextjs/server");
    const session = await auth();
    if (session.orgId) {
      const clerkApiKey = process.env.CLERK_SECRET_KEY;
      const res = await fetch(`https://api.clerk.com/v1/organizations/${session.orgId}`, {
        headers: { Authorization: `Bearer ${clerkApiKey}` },
        cache: "no-store",
      });
      if (res.ok) {
        const org = await res.json();
        // The raw license key is an API credential — only read it for users
        // with license:manage. Viewers get tier/customer-id (non-secret) only
        // and never have the key bound server-side (Sprint D1 BLOCK-2).
        licenseKey = isAdmin ? org.public_metadata?.metricguard_license_key || null : null;
        tier = org.public_metadata?.tier || "free";
        stripeCustomerId = org.public_metadata?.stripe_customer_id || null;
      }
    }
  } catch {
    // Falls back to defaults above
  }

  // DB is the source of truth for tier + dates. Clerk metadata can lag
  // (e.g. orgs provisioned before the tier-sync fix) so we trust the API
  // when it's reachable and only fall back to Clerk on outage.
  let purchasedAt: string | null = null;
  let expiresAt: string | null = null;
  let paymentStatus: string | null = null;
  if (licenseKey) {
    try {
      const apiUrl =
        process.env.NEXT_PUBLIC_API_URL ||
        process.env.METRICGUARD_API_URL ||
        "https://api.metricguard.io";
      const res = await fetch(`${apiUrl}/api/v1/license/info`, {
        headers: { "X-License-Key": licenseKey },
        cache: "no-store",
      });
      if (res.ok) {
        const info = await res.json();
        if (info.tier) tier = info.tier;
        purchasedAt = info.purchased_at || null;
        expiresAt = info.expires_at || null;
        paymentStatus = info.payment_status || null;
      }
    } catch {
      // Keep Clerk-derived tier if license/info is unreachable
    }
  }

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold">Settings</h1>
        <p className="text-sm text-muted-foreground">
          Organization settings, billing, and integrations.
        </p>
      </div>

      {/* License Key Section */}
      <div className="rounded-xl border border-border bg-background p-6">
        <h2 className="text-lg font-semibold">License Key</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Your license key authenticates the MetricGuard CLI. Add it to your CI/CD pipeline as{" "}
          <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">METRICGUARD_LICENSE_KEY</code>.
        </p>
        <div className="mt-4">
          {/* Only users with license:manage (admins) receive the raw key in the
              client payload. Viewers get null so the key never reaches their
              browser (Sprint D1 / frontend audit Issue 3). The server-side
              license/info fetch above still runs for tier/date display. */}
          <LicenseKeyManager
            isAdmin={isAdmin}
            orgId={orgId || ""}
            licenseKey={isAdmin ? licenseKey : null}
          />
        </div>
      </div>

      {/* Billing Section */}
      <BillingSection
        isAdmin={isAdmin}
        tier={tier}
        stripeCustomerId={stripeCustomerId}
        purchasedAt={purchasedAt}
        expiresAt={expiresAt}
        paymentStatus={paymentStatus}
      />

      {/* Integrations Section */}
      <IntegrationsSection isAdmin={isAdmin} />

      {/* RBAC Info */}
      <div className="rounded-xl border border-border bg-background p-6">
        <h2 className="text-lg font-semibold">Roles & Permissions</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Manage team members and roles in your Clerk organization settings.
        </p>
        <div className="mt-4 overflow-hidden rounded-lg border border-border">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border bg-muted">
                <th className="px-4 py-2 text-left font-medium text-muted-foreground">Role</th>
                <th className="px-4 py-2 text-left font-medium text-muted-foreground">View Scans</th>
                <th className="px-4 py-2 text-left font-medium text-muted-foreground">Manage Licenses</th>
                <th className="px-4 py-2 text-left font-medium text-muted-foreground">Settings</th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-b border-border">
                <td className="px-4 py-2 font-medium">Admin</td>
                <td className="px-4 py-2 text-success">Yes</td>
                <td className="px-4 py-2 text-success">Yes</td>
                <td className="px-4 py-2 text-success">Yes</td>
              </tr>
              <tr>
                <td className="px-4 py-2 font-medium">Viewer</td>
                <td className="px-4 py-2 text-success">Yes</td>
                <td className="px-4 py-2 text-destructive">No</td>
                <td className="px-4 py-2 text-destructive">No</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
