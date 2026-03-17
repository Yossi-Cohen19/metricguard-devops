export const dynamic = "force-dynamic";

import { hasPermission } from "@/lib/roles";
import { safeAuth } from "@/lib/auth-helper";
import { LicenseKeyManager } from "@/components/dashboard/license-key-manager";
import { BillingSection } from "@/components/dashboard/billing-section";
import { IntegrationsSection } from "@/components/dashboard/integrations-section";

export default async function SettingsPage() {
  const { orgRole, orgId } = await safeAuth();
  const isAdmin = orgRole ? hasPermission(orgRole, "license:manage") : false;

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold">Settings</h1>
        <p className="text-sm text-[hsl(var(--muted-foreground))]">
          Organization settings, billing, and integrations.
        </p>
      </div>

      {/* License Key Section */}
      <div className="rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] p-6">
        <h2 className="text-lg font-semibold">PRO License Key</h2>
        <p className="mt-1 text-sm text-[hsl(var(--muted-foreground))]">
          Your license key authenticates the MetricGuard CLI and unlocks PRO features.
          Add it to your CI/CD pipeline as <code className="rounded bg-[hsl(var(--muted))] px-1.5 py-0.5 font-mono text-xs">METRICGUARD_LICENSE_KEY</code>.
        </p>
        <div className="mt-4">
          <LicenseKeyManager isAdmin={isAdmin} orgId={orgId || ""} />
        </div>
      </div>

      {/* Billing Section */}
      <BillingSection isAdmin={isAdmin} />

      {/* Integrations Section */}
      <IntegrationsSection isAdmin={isAdmin} />

      {/* RBAC Info */}
      <div className="rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] p-6">
        <h2 className="text-lg font-semibold">Roles & Permissions</h2>
        <p className="mt-1 text-sm text-[hsl(var(--muted-foreground))]">
          Manage team members and roles in your Clerk organization settings.
        </p>
        <div className="mt-4 overflow-hidden rounded-lg border border-[hsl(var(--border))]">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[hsl(var(--border))] bg-[hsl(var(--muted))]">
                <th className="px-4 py-2 text-left font-medium text-[hsl(var(--muted-foreground))]">Role</th>
                <th className="px-4 py-2 text-left font-medium text-[hsl(var(--muted-foreground))]">View Scans</th>
                <th className="px-4 py-2 text-left font-medium text-[hsl(var(--muted-foreground))]">Manage Licenses</th>
                <th className="px-4 py-2 text-left font-medium text-[hsl(var(--muted-foreground))]">Settings</th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-b border-[hsl(var(--border))]">
                <td className="px-4 py-2 font-medium">Admin</td>
                <td className="px-4 py-2 text-[hsl(var(--success))]">Yes</td>
                <td className="px-4 py-2 text-[hsl(var(--success))]">Yes</td>
                <td className="px-4 py-2 text-[hsl(var(--success))]">Yes</td>
              </tr>
              <tr>
                <td className="px-4 py-2 font-medium">Viewer</td>
                <td className="px-4 py-2 text-[hsl(var(--success))]">Yes</td>
                <td className="px-4 py-2 text-[hsl(var(--destructive))]">No</td>
                <td className="px-4 py-2 text-[hsl(var(--destructive))]">No</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
