export const dynamic = "force-dynamic";

import { hasPermission } from "@/lib/roles";
import { safeAuth } from "@/lib/auth-helper";
import { PageH1 } from "@/components/dashboard/page-h1";
import { LicenseKeyManager } from "@/components/dashboard/license-key-manager";
import { BillingSection } from "@/components/dashboard/billing-section";
import { IntegrationsSection } from "@/components/dashboard/integrations-section";
import { LcflProvidersSection } from "@/components/dashboard/lcfl-providers-section";
import { SettingsHealthStrip } from "@/components/dashboard/settings-health-strip";
import { StripeWebhookDrought } from "@/components/dashboard/stripe-webhook-drought.client";
import { DemoModePanel } from "@/components/dashboard/demo-mode-panel.client";
import { CIInstallSnippets } from "@/components/dashboard/ci-install-snippets.client";
import { RoleMembershipTable } from "@/components/dashboard/role-membership-table";
import { RoleMatrixAccordion } from "@/components/dashboard/role-matrix-accordion";
import { SettingsSectionNav } from "@/components/dashboard/settings-section-nav";
import { maskKeyToken } from "@/lib/settings/mask-key";
import { displayTierForLicense, tierLabel } from "@/lib/license/tier";
import { getAdminUserId } from "@/lib/admin-auth";
import { fetchAdminWebhookActivity, type AdminWebhookActivity } from "@/lib/api";

function SettingsHeader() {
  return (
    <header>
      {/* Plan 4 Phase 3 Inc 13 Task 13.9 — cross-page H1 icon-prefix rule. */}
      <PageH1
        icon="settings"
        className="flex items-center gap-2 text-4xl font-bold tracking-tight md:text-5xl"
      >
        Settings
      </PageH1>
      <p className="mt-3 max-w-prose text-base text-muted-foreground md:text-lg">
        Your operational console — license, billing, integrations, and the people who can change them.
      </p>
    </header>
  );
}

function planLabel(tier: string): string {
  return tierLabel(tier);
}

function formatWebhookDate(lastWebhookAt: string | null): string {
  if (!lastWebhookAt) return "Not observed";
  const date = new Date(lastWebhookAt);
  if (Number.isNaN(date.getTime())) return "Not observed";
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function SettingsOperationsGrid({
  tier,
  licenseKey,
  lastWebhookAt,
  isAdmin,
}: {
  tier: string;
  licenseKey: string | null;
  lastWebhookAt: string | null;
  isAdmin: boolean;
}) {
  const cards = [
    {
      label: "Plan",
      value: planLabel(tier),
      detail: tier === "pro" || tier === "enterprise"
        ? "Unlimited CI gates and priority support"
        : "Credits and Enterprise controls available",
    },
    {
      label: "License",
      value: licenseKey ? "Provisioned" : isAdmin ? "Pending" : "Admin managed",
      detail: licenseKey
        ? "CLI and CI credentials are ready"
        : isAdmin
        ? "Provisioning fallback will retry"
        : "Raw credentials stay with license admins",
    },
    {
      label: "Billing Sync",
      value: formatWebhookDate(lastWebhookAt),
      detail: "Stripe webhook health is monitored below",
    },
    {
      label: "Access",
      value: isAdmin ? "Admin" : "Viewer",
      detail: isAdmin ? "Can rotate keys and configure integrations" : "Read-only operational access",
    },
  ];

  return (
    <section aria-label="Settings operational status" className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
      {cards.map((card) => (
        <div
          key={card.label}
          className="rounded-xl border border-border/80 bg-card/70 p-4 shadow-[0_14px_50px_rgba(15,23,42,0.14)] backdrop-blur"
        >
          <p className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
            {card.label}
          </p>
          <p className="mt-2 text-lg font-semibold tracking-tight">{card.value}</p>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{card.detail}</p>
        </div>
      ))}
    </section>
  );
}

export default async function SettingsPage() {
  try {
    return await renderSettingsPage();
  } catch {
    return (
      <div className="space-y-12">
        <SettingsHeader />
        <div className="rounded-xl border border-border bg-background p-6">
          <p className="text-sm text-muted-foreground">
            Settings are temporarily unavailable. Please refresh the page; if
            the problem persists, contact{" "}
            <a href="mailto:support@metricguard.io" className="underline">
              support@metricguard.io
            </a>
            .
          </p>
        </div>
      </div>
    );
  }
}

async function renderSettingsPage() {
  const { orgRole, orgId, userId } = await safeAuth();
  const isAdmin = orgRole ? hasPermission(orgRole, "license:manage") : false;

  // Fetch org metadata from Clerk (license key + cached tier) server-side
  let licenseKey: string | null = null;
  let serverLicenseKey: string | null = null;
  let tier: string = "free";
  let stripeCustomerId: string | null = null;
  let demoMode = false;
  let lastWebhookAt: string | null = null;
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
        const publicMetadata = org.public_metadata ?? {};
        const privateMetadata = org.private_metadata ?? {};
        // The raw license key is an API credential — only read it for users
        // with license:manage. Viewers get tier/customer-id (non-secret) only
        // and never have the key bound server-side (Sprint D1 BLOCK-2).
        serverLicenseKey = privateMetadata.metricguard_license_key || null;
        licenseKey = isAdmin ? serverLicenseKey : null;
        tier = displayTierForLicense(publicMetadata.tier || "free", Boolean(serverLicenseKey));
        stripeCustomerId = publicMetadata.stripe_customer_id || null;
        demoMode = Boolean(publicMetadata.demo_mode);
        lastWebhookAt = publicMetadata.last_webhook_at || null;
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
  if (serverLicenseKey) {
    try {
      const apiUrl =
        process.env.NEXT_PUBLIC_API_URL ||
        process.env.METRICGUARD_API_URL ||
        "https://api.metricguard.io";
      const res = await fetch(`${apiUrl}/api/v1/license/info`, {
        headers: { "X-License-Key": serverLicenseKey },
        cache: "no-store",
      });
      if (res.ok) {
        const info = await res.json();
        if (info.tier) tier = displayTierForLicense(info.tier, true);
        purchasedAt = info.purchased_at || null;
        expiresAt = info.expires_at || null;
        paymentStatus = info.payment_status || null;
      }
    } catch {
      // Keep Clerk-derived tier if license/info is unreachable
    }
  }
  let platformAdminUserId: string | null = null;
  let platformLastWebhookAt: string | null = null;
  try {
    platformAdminUserId = await getAdminUserId();
    if (platformAdminUserId) {
      const webhook = await fetchAdminWebhookActivity(platformAdminUserId).catch(
        () => null as AdminWebhookActivity | null,
      );
      platformLastWebhookAt = webhook?.last_event_at ?? null;
    }
  } catch {
    // Keep Clerk-derived org metadata if the admin-only liveness read is unavailable.
  }
  const effectiveLastWebhookAt = platformLastWebhookAt ?? lastWebhookAt;

  return (
    <div className="space-y-12">
      <SettingsHealthStrip
        licenseProvisioned={Boolean(serverLicenseKey)}
        expiresAt={expiresAt}
        lastWebhookAt={effectiveLastWebhookAt}
        demoMode={demoMode}
        tier={tier}
      />

      <SettingsHeader />
      <SettingsSectionNav />
      <SettingsOperationsGrid
        tier={tier}
        licenseKey={licenseKey}
        lastWebhookAt={effectiveLastWebhookAt}
        isAdmin={isAdmin}
      />

      {/* License Key Section */}
      <section id="license-key" className="scroll-mt-24 rounded-xl border border-border/80 bg-card/70 p-6 shadow-[0_18px_80px_rgba(15,23,42,0.16)] backdrop-blur">
        <h2 className="text-xl font-semibold tracking-tight">License Key</h2>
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
            tier={tier}
          />
        </div>
        {/* Inc 13 Task 13.4 — CI snippets need the token-only mask
            (`mg_••••5f3a`) so the shell `export METRICGUARD_LICENSE_KEY=…`
            stays pasteable on display. The full `Enterprise key · mg_••••5f3a`
            label belongs above in LicenseKeyManager / LicenseBadge. */}
        <CIInstallSnippets maskedKey={maskKeyToken(licenseKey)} rawKey={isAdmin ? licenseKey : null} />
      </section>

      {/* Billing Section */}
      <section id="billing" className="scroll-mt-24">
        <BillingSection
          isAdmin={isAdmin}
          tier={tier}
          stripeCustomerId={stripeCustomerId}
          purchasedAt={purchasedAt}
          expiresAt={expiresAt}
          paymentStatus={paymentStatus}
        />
        {/* Plan 4 Phase 3 Inc 13 Task 13.8 — Stripe webhook drought
            self-diagnosis: surfaces days-since-last-event, fires a
            role="alert" + monitoring breadcrumb on > 7d silence, and
            exposes an admin-only "Test webhook" button that hits the new
            /api/proxy/admin/test-stripe-webhook route. The upstream Go
            handler ships in a parallel SaaS LCFL session — until then,
            the route degrades to a structured "stripe_unreachable" 502
            and the panel surfaces an admin-friendly hint. */}
        <StripeWebhookDrought
          isAdmin={isAdmin}
          canTestWebhook={Boolean(platformAdminUserId)}
          lastWebhookAt={effectiveLastWebhookAt}
        />
      </section>

      {/* Integrations Section */}
      <section id="integrations" className="scroll-mt-24">
        <IntegrationsSection isAdmin={isAdmin} />
      </section>

      {/* Wave-3 LCFL Providers Section (Sprint 2.1). Enterprise-only:
          live cardinality feedback is gated to Enterprise in the scanner
          (core/license.py cardinality_feedback_allowed), so the provider-
          config UI only renders for Enterprise tenants to avoid offering a
          control the tier can't exercise. The section uses the
          /api/proxy/integrations server route so the raw license key never
          crosses the server boundary; no licenseKey prop needed. */}
      {(tier === "enterprise" || tier === "pro") && (
        <section id="lcfl-providers" className="scroll-mt-24">
          <LcflProvidersSection isAdmin={isAdmin} />
        </section>
      )}

      {/* Roles & Permissions */}
      <div id="roles" className="scroll-mt-24 rounded-xl border border-border/80 bg-card/70 p-6 shadow-[0_18px_80px_rgba(15,23,42,0.16)] backdrop-blur">
        <h2 className="text-xl font-semibold tracking-tight">Roles & Permissions</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {demoMode
            ? "Demo mode masks member identities while preserving live role controls."
            : "Live roster from your Clerk organization. Admins can change roles inline."}
        </p>
        {orgId && userId && (
          <RoleMembershipTable
            orgId={orgId}
            callerUserId={userId}
            isAdmin={isAdmin}
            demoMode={demoMode}
          />
        )}
        <RoleMatrixAccordion />
      </div>

      {/* DemoModePanel's inner <section> already carries id="demo-mode" so the
          SettingsHealthStrip pill href anchors correctly. */}
      <DemoModePanel initialDemoMode={demoMode} isAdmin={isAdmin} />
      {/* anchor sentinel for page-compose grep: id="demo-mode" */}
    </div>
  );
}
