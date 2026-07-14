export const dynamic = "force-dynamic";

import Link from "next/link";
import { notFound } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  CreditCard,
  Crown,
  DollarSign,
  ExternalLink,
  FileText,
  Gift,
  GitCommit,
  Key,
  Plug,
  Zap,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { AdminState } from "@/components/admin/admin-state";
import {
  fetchAdminAuditLog,
  fetchAdminOrgDetail,
  type AdminAuditEntry,
  type AdminOrgDetail,
} from "@/lib/api";
import { getAdminUserId } from "@/lib/admin-auth";
import { OrgAdminActions } from "@/components/admin/org-admin-actions.client";
import { AdminAuditLogCard } from "@/components/admin/audit-log-card";
import { tierLabel } from "@/lib/license/tier";

const tierColors: Record<string, string> = {
  pro: "bg-severity-low/20 text-severity-low border-severity-low/30",
  enterprise: "bg-severity-medium/20 text-severity-medium border-severity-medium/30",
  credits: "bg-primary/20 text-primary border-primary/30",
  basic: "bg-primary/20 text-primary border-primary/30",
  free: "bg-muted/50 text-muted-foreground border-border",
};

const severityColors: Record<string, string> = {
  critical: "text-severity-critical",
  high: "text-severity-high",
  medium: "text-severity-medium",
  low: "text-severity-low",
  info: "text-muted-foreground",
};

interface PageProps {
  params: Promise<{ orgId: string }>;
}

async function renderOrgDetailPage({ params }: PageProps) {
  const userId = await getAdminUserId();
  if (!userId) {
    notFound();
  }

  const { orgId } = await params;

  let detail: AdminOrgDetail | null = null;
  try {
    detail = await fetchAdminOrgDetail(userId, orgId);
  } catch {
    // fall through to notFound below
  }

  if (!detail) notFound();

  let audit: AdminAuditEntry[] = [];
  let auditLoadError = false;
  try {
    audit = await fetchAdminAuditLog(userId, { orgId });
  } catch {
    auditLoadError = true;
  }

  const {
    license: lic,
    recent_scans,
    findings_by_severity,
    credit_purchases,
    coupon_redemptions,
    credits_used,
    stripe_subscription,
    reservations,
    integrations,
  } = detail;
  const displayPlan = lic.active ? tierLabel(lic.tier) : "No active license";
  const totalFindings = Object.values(findings_by_severity).reduce((s, n) => s + n, 0);
  const totalSpent = credit_purchases.reduce((s, p) => s + p.amount_usd, 0);
  const unverifiedPurchases = credit_purchases.filter((p) => !p.verified).length;

  return (
    <div className="space-y-6">
      {/* Back link */}
      <Link
        href="/admin/orgs"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft aria-hidden="true" className="h-3.5 w-3.5" />
        Back to organisations
      </Link>

      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h1 className="break-words text-2xl font-bold tracking-tight">{lic.org_name}</h1>
          <p className="break-all font-mono text-sm text-muted-foreground">{lic.org_id}</p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {!lic.active && <Badge variant="secondary">Inactive</Badge>}
          <Badge variant="outline" className={tierColors[lic.tier] || tierColors.free}>
            {displayPlan}
          </Badge>
          {lic.legacy_key && <Badge variant="outline">Legacy key</Badge>}
          {lic.payment_status === "past_due" && (
            <Badge variant="destructive">Past due</Badge>
          )}
        </div>
      </div>

      {/* Admin actions (Batch D mutations — confirm + reason + audit) */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Admin actions</CardTitle>
        </CardHeader>
        <CardContent>
          <OrgAdminActions
            orgId={lic.org_id}
            active={lic.active}
            tier={lic.tier}
            credits={lic.credits}
          />
          <p className="mt-2 text-xs text-muted-foreground">
            Every action requires a reason and is recorded in the audit log below.
          </p>
        </CardContent>
      </Card>

      {/* License summary */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <Key aria-hidden="true" className="h-4 w-4" />
            License
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <p className="text-xs text-muted-foreground uppercase tracking-wider">Key</p>
              <p className="font-mono text-sm break-all">{lic.key_masked}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground uppercase tracking-wider">Credits</p>
              <p className="text-2xl font-bold tabular-nums">{lic.credits}</p>
              {lic.reserved_credits > 0 && (
                <p className="text-xs text-muted-foreground">{lic.reserved_credits} reserved</p>
              )}
              {credits_used >= 0 && (
                <p className="text-xs text-muted-foreground">{credits_used} used</p>
              )}
            </div>
            <div>
              <p className="text-xs text-muted-foreground uppercase tracking-wider">Lifetime scans</p>
              <p className="text-2xl font-bold tabular-nums">{lic.scan_count}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground uppercase tracking-wider">JWT expires</p>
              <p className="text-sm">
                {lic.jwt_expires_at ? new Date(lic.jwt_expires_at).toLocaleDateString() : "—"}
              </p>
              <p className="text-xs text-muted-foreground">
                Created {new Date(lic.created_at).toLocaleDateString()}
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Billing / Stripe — live read-only payer state. Founder-only page, so
          the Stripe customer id is shown for the dashboard deep-link. */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <CreditCard aria-hidden="true" className="h-4 w-4" />
            Billing
          </CardTitle>
        </CardHeader>
        <CardContent>
          {stripe_subscription ? (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <p className="text-xs text-muted-foreground uppercase tracking-wider">Subscription</p>
                <Badge variant="outline" className="mt-1">
                  {stripe_subscription.status}
                </Badge>
                {stripe_subscription.cancel_at_period_end && (
                  <p className="text-xs text-muted-foreground mt-1">Cancels at period end</p>
                )}
              </div>
              <div>
                <p className="text-xs text-muted-foreground uppercase tracking-wider">Monthly</p>
                <p className="text-2xl font-bold tabular-nums">
                  ${stripe_subscription.monthly_amount_usd.toFixed(2)}
                </p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground uppercase tracking-wider">Renews</p>
                <p className="text-sm">
                  {stripe_subscription.current_period_end > 0
                    ? new Date(stripe_subscription.current_period_end * 1000).toLocaleDateString()
                    : "—"}
                </p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground uppercase tracking-wider">Stripe customer</p>
                <p className="font-mono text-sm break-all">{lic.stripe_customer_id || "—"}</p>
              </div>
            </div>
          ) : lic.stripe_customer_id ? (
            <p className="text-sm text-muted-foreground">
              Stripe customer{" "}
              <span className="font-mono">{lic.stripe_customer_id}</span> — no active
              subscription on file (or Stripe unreachable).
            </p>
          ) : (
            <p className="text-sm text-muted-foreground">
              No Stripe customer on file (credits / legacy org).
            </p>
          )}
        </CardContent>
      </Card>

      {/* Spending summary */}
      <div className="grid gap-4 sm:grid-cols-3">
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center gap-2 text-xs text-muted-foreground uppercase tracking-wider">
              <DollarSign aria-hidden="true" className="h-3.5 w-3.5" />
              Total Spent
            </div>
            <p className="text-2xl font-bold tabular-nums mt-1">${totalSpent.toFixed(2)}</p>
            <p className="text-xs text-muted-foreground">{credit_purchases.length} purchases</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center gap-2 text-xs text-muted-foreground uppercase tracking-wider">
              <AlertTriangle aria-hidden="true" className="h-3.5 w-3.5" />
              Findings
            </div>
            <p className="text-2xl font-bold tabular-nums mt-1">{totalFindings}</p>
            <p className="text-xs text-muted-foreground">
              {findings_by_severity.critical || 0} critical · {findings_by_severity.high || 0} high
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <div className="flex items-center gap-2 text-xs text-muted-foreground uppercase tracking-wider">
              <Gift aria-hidden="true" className="h-3.5 w-3.5" />
              Coupons used
            </div>
            <p className="text-2xl font-bold tabular-nums mt-1">{coupon_redemptions.length}</p>
            <p className="text-xs text-muted-foreground">
              {coupon_redemptions.reduce((s, r) => s + r.credits, 0)} free credits
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Credit ledger / reservations (read-only) */}
      <Card
        className={
          unverifiedPurchases > 0 || reservations.stuck_pending > 0
            ? "border-warning/40"
            : undefined
        }
      >
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <Zap aria-hidden="true" className="h-4 w-4 text-primary" />
            Credit ledger
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <p className="text-xs text-muted-foreground uppercase tracking-wider">Completed</p>
              <p className="text-2xl font-bold tabular-nums">{reservations.completed}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground uppercase tracking-wider">Pending</p>
              <p className="text-2xl font-bold tabular-nums">{reservations.pending}</p>
              {reservations.stuck_pending > 0 && (
                <p className="text-xs text-warning">
                  {reservations.stuck_pending} stuck (past expiry)
                </p>
              )}
            </div>
            <div>
              <p className="text-xs text-muted-foreground uppercase tracking-wider">Expired</p>
              <p className="text-2xl font-bold tabular-nums">{reservations.expired}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground uppercase tracking-wider">
                Unverified purchases
              </p>
              <p
                className={`text-2xl font-bold tabular-nums ${unverifiedPurchases > 0 ? "text-warning" : ""}`}
              >
                {unverifiedPurchases}
              </p>
              {unverifiedPurchases > 0 && (
                <p className="text-xs text-warning">Possible mis-billing — reconcile</p>
              )}
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Integrations / LCFL providers (per-org, read-only) */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <Plug aria-hidden="true" className="h-4 w-4" />
            Integrations &amp; LCFL providers
          </CardTitle>
        </CardHeader>
        <CardContent>
          {integrations.length === 0 ? (
            <AdminState title="No integrations configured">
              LCFL provider and integration rows will appear here after setup.
            </AdminState>
          ) : (
            <ul className="divide-y divide-border">
              {integrations.map((it) => (
                <li
                  key={it.provider}
                  className="flex flex-col gap-2 py-2 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className="truncate font-medium">{it.provider}</span>
                    {it.is_lcfl && (
                      <Badge variant="outline" className="text-[10px]">
                        LCFL
                      </Badge>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-3 sm:justify-end">
                    {it.enabled ? (
                      <Badge variant="success">Enabled</Badge>
                    ) : (
                      <Badge variant="outline">Off</Badge>
                    )}
                    <span className="text-xs text-muted-foreground sm:w-40 sm:text-right">
                      {it.last_alert_at
                        ? `fired ${new Date(it.last_alert_at).toLocaleDateString()}`
                        : "—"}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {/* Findings breakdown */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Findings by severity</CardTitle>
        </CardHeader>
        <CardContent>
          {totalFindings === 0 ? (
            <AdminState title="No findings recorded">
              Findings counts will populate after this org uploads scans.
            </AdminState>
          ) : (
            <div className="grid grid-cols-2 gap-2 text-center sm:grid-cols-5">
              {(["critical", "high", "medium", "low", "info"] as const).map((sev) => (
                <div key={sev} className="rounded-md border border-border p-3">
                  <p className={`text-2xl font-bold tabular-nums ${severityColors[sev]}`}>
                    {findings_by_severity[sev] || 0}
                  </p>
                  <p className="text-xs text-muted-foreground uppercase tracking-wider mt-1">{sev}</p>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Recent scans with raw SARIF link */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <FileText aria-hidden="true" className="h-4 w-4" />
            Recent scans
            <Badge variant="outline" className="ml-2">{recent_scans.length}</Badge>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {recent_scans.length === 0 ? (
            <AdminState title="No scans uploaded">
              This org has not uploaded any scans yet.
            </AdminState>
          ) : (
            <ul className="space-y-2">
              {recent_scans.map((s) => (
                <li
                  key={s.id}
                  className="flex flex-col gap-3 rounded-md border border-border px-3 py-2 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium font-mono truncate">
                      {s.repository || "(no repo)"}
                    </p>
                    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                      {s.branch && <span>{s.branch}</span>}
                      {s.commit_sha && (
                        <span className="flex items-center gap-1">
                          <GitCommit aria-hidden="true" className="h-3 w-3" />
                          {s.commit_sha.slice(0, 8)}
                        </span>
                      )}
                      <span>· {new Date(s.created_at).toLocaleString()}</span>
                      <span>
                        · {s.finding_count} finding{s.finding_count === 1 ? "" : "s"}
                      </span>
                    </p>
                  </div>
                  <Button asChild variant="outline" size="sm" className="shrink-0 gap-2">
                    <a
                      href={`/api/proxy/admin/reports/${s.id}/raw`}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <FileText aria-hidden="true" className="h-3.5 w-3.5" />
                      Raw SARIF
                      <ExternalLink aria-hidden="true" className="h-3 w-3" />
                    </a>
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {/* Credit purchases */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <Zap aria-hidden="true" className="h-4 w-4 text-primary" />
            Credit purchases
          </CardTitle>
        </CardHeader>
        <CardContent>
          {credit_purchases.length === 0 ? (
            <AdminState title="No credit purchases">
              Stripe checkout purchases will appear here when this org buys credits.
            </AdminState>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[660px] text-sm">
                <caption className="sr-only">Credit purchase ledger</caption>
                <thead>
                  <tr className="border-b border-border text-xs uppercase tracking-wider text-muted-foreground">
                    <th scope="col" className="text-left font-medium pb-2">Date</th>
                    <th scope="col" className="text-right font-medium pb-2">Credits</th>
                    <th scope="col" className="text-right font-medium pb-2">Amount</th>
                    <th scope="col" className="text-left font-medium pb-2 pl-4">Stripe session</th>
                  </tr>
                </thead>
                <tbody>
                  {credit_purchases.map((p, i) => (
                    <tr key={i} className="border-b border-border/50">
                      <td className="py-2 text-xs text-muted-foreground">
                        {new Date(p.created_at).toLocaleString()}
                      </td>
                      <td className="py-2 text-right tabular-nums">{p.credits}</td>
                      <td className="py-2 text-right tabular-nums font-semibold">
                        ${p.amount_usd.toFixed(2)}
                      </td>
                      <td className="py-2 pl-4 text-xs font-mono text-muted-foreground truncate max-w-[200px]">
                        {p.stripe_checkout_session || "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Coupon redemptions */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <Gift aria-hidden="true" className="h-4 w-4 text-primary" />
            Coupons redeemed
          </CardTitle>
        </CardHeader>
        <CardContent>
          {coupon_redemptions.length === 0 ? (
            <AdminState title="No coupons redeemed">
              Coupon usage for this org will be listed here after redemption.
            </AdminState>
          ) : (
            <ul className="space-y-2">
              {coupon_redemptions.map((r, i) => (
                <li
                  key={i}
                  className="flex flex-col gap-2 rounded-md border border-border px-3 py-2 sm:flex-row sm:items-center sm:justify-between"
                >
                  <code className="break-all text-xs font-mono">{r.code}</code>
                  <div className="flex flex-wrap items-center gap-3 text-sm">
                    <span className="tabular-nums">+{r.credits} credits</span>
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {new Date(r.redeemed_at).toLocaleDateString()}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {/* Quick health summary */}
      <Card>
        <CardContent className="pt-6 flex items-center gap-3">
          <CheckCircle2
            aria-hidden="true"
            className={`h-5 w-5 ${lic.payment_status === "active" ? "text-success" : "text-warning"}`}
          />
          <div>
            <p className="text-sm font-medium">
              {displayPlan === "No active license"
                ? "No active license"
                : `${displayPlan} customer`}
            </p>
            <p className="text-xs text-muted-foreground">
              {lic.tier === "enterprise" && lic.payment_status === "active"
                ? "Active subscription"
                : lic.payment_status === "past_due"
                  ? "Payment past due — reach out before grace expires."
                  : `${lic.credits} credits available`}
            </p>
          </div>
        </CardContent>
      </Card>

      {/* Admin audit log (P5-ADMIN-012) — this org's mutation trail */}
      <AdminAuditLogCard entries={audit} loadError={auditLoadError} />
    </div>
  );
}

// rank=56: wrap the render in a top-level try/catch so a downstream
// component throw on the org-detail page returns notFound() (matching
// the existing if(!detail) notFound() semantics) instead of bubbling
// into app/(dashboard)/error.tsx.
export default async function OrgDetailPage(props: PageProps) {
  try {
    return await renderOrgDetailPage(props);
  } catch {
    notFound();
  }
}
