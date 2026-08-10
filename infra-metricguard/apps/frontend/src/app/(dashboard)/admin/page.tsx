export const dynamic = "force-dynamic";

import Link from "next/link";
import { notFound } from "next/navigation";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BarChart3,
  Building2,
  CheckCircle2,
  Crown,
  DollarSign,
  Plug,
  ShieldAlert,
  TrendingUp,
  UserPlus,
  Users,
  Zap,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { AdminKPI } from "@/components/admin/admin-kpi";
import { FinOpsDebtHero } from "@/components/admin/finops-debt-hero";
import { CostEstimateValue } from "@/components/findings/cost-estimate-value";
import { CouponTable } from "@/components/admin/coupon-table";
import { CouponCreator } from "@/components/admin/coupon-creator.client";
import { AdminHeader } from "@/components/admin/admin-header";
import { AdminState } from "@/components/admin/admin-state";
import { ENTERPRISE_MONTHLY_USD } from "@/lib/pricing";
import {
  fetchAdminLcflSummary,
  fetchAdminMetrics,
  fetchAdminRecentOrgs,
  fetchAdminScanErrors,
  fetchAdminStripeDrift,
  fetchAdminWebhookActivity,
  type AdminLcflProvider,
  type AdminMetrics,
  type AdminRecentOrg,
  type AdminScanError,
  type AdminStripeDrift,
  type AdminWebhookActivity,
} from "@/lib/api";
import { getAdminUserId } from "@/lib/admin-auth";
import { webhookDroughtStatus } from "@/lib/admin-webhook";
import {
  aggregateCostCoverage,
  costCoverageComplete,
  type CostCoverage,
} from "@/lib/findings/cost-state";
import { tierLabel } from "@/lib/license/tier";

const fmtUSD = (n: number) =>
  n >= 1000
    ? `$${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k`
    : `$${n.toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
const fmtUSDPrecise = (n: number) =>
  `$${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function adminCostCoverage({
  knownTotal,
  totalCount,
  withheldCount,
  unknownCount,
}: {
  knownTotal: number;
  totalCount?: number;
  withheldCount?: number;
  unknownCount?: number;
}): CostCoverage {
  const markersPresent = withheldCount !== undefined && unknownCount !== undefined;
  return aggregateCostCoverage({
    knownTotal,
    // Admin legacy payloads without both additive markers are unavailable,
    // including the empty-looking fallback payload. Withholding totalCount
    // prevents an unmarked zero population from being mistaken for proven $0.
    totalCount: markersPresent ? totalCount : undefined,
    withheldCount,
    unknownCount,
  });
}

function AdminTopOrgCostValue({
  org,
}: {
  org: AdminMetrics["top_orgs"][number];
}) {
  const coverage = adminCostCoverage({
    knownTotal: org.total_cost,
    totalCount: org.open_findings,
    withheldCount: org.open_cost_withheld_count,
    unknownCount: org.open_cost_unknown_count,
  });
  const formattedKnownValue = `$${org.total_cost.toLocaleString()}/mo`;

  if (costCoverageComplete(coverage)) {
    return `${formattedKnownValue} waste detected`;
  }

  return (
    <CostEstimateValue
      formattedKnownValue={formattedKnownValue}
      coverage={coverage}
    />
  );
}

type AdminLoad<T> = {
  data: T;
  failed: boolean;
  label: string;
};

async function loadAdmin<T>(
  label: string,
  task: Promise<T>,
  fallback: T,
): Promise<AdminLoad<T>> {
  try {
    return { data: await task, failed: false, label };
  } catch {
    return { data: fallback, failed: true, label };
  }
}

function AdminFallback() {
  return (
    <div className="admin-a11y-scope space-y-6">
      <AdminHeader />
      <AdminState title="Admin console temporarily unavailable" tone="error">
        The founder shell loaded, but the dashboard data could not render. Retry
        after the admin API recovers.
      </AdminState>
    </div>
  );
}

async function renderAdminPage() {
  const userId = await getAdminUserId();
  if (!userId) {
    notFound();
  }

  const fallbackMetrics: AdminMetrics = {
    total_orgs: 0,
    total_scans: 0,
    total_users: -1,
    new_orgs_7d: 0,
    new_orgs_30d: 0,
    tier_enterprise: 0,
    tier_credits: 0,
    tier_free_legacy: 0,
    past_due: 0,
    mrr_usd: 0,
    arr_usd: 0,
    mrr_source: "estimated",
    credit_revenue_all_time_usd: 0,
    credit_revenue_30d_usd: 0,
    total_credits_purchased: 0,
    scans_7d: 0,
    scans_30d: 0,
    active_orgs_30d: 0,
    total_findings: 0,
    open_findings: 0,
    critical_open: 0,
    total_coupon_redemptions: 0,
    credits_granted_by_coupons: 0,
    coupon_breakdown: [],
    total_estimated_waste_usd: 0,
    total_saved_usd: 0,
    top_orgs: [],
  };

  const fallbackWebhook: AdminWebhookActivity = {
    last_event_at: null,
    recent: [],
    type_histogram_7d: [],
  };

  const [
    metricsResult,
    recentOrgsResult,
    scanErrorsResult,
    driftResult,
    lcflResult,
    webhookResult,
  ] = await Promise.all([
    loadAdmin("metrics", fetchAdminMetrics(userId), fallbackMetrics),
    loadAdmin(
      "recent orgs",
      fetchAdminRecentOrgs(userId, 10),
      [] as AdminRecentOrg[],
    ),
    loadAdmin(
      "scan failures",
      fetchAdminScanErrors(userId, 20),
      [] as AdminScanError[],
    ),
    loadAdmin(
      "Stripe drift",
      fetchAdminStripeDrift(userId),
      null as AdminStripeDrift | null,
    ),
    loadAdmin(
      "LCFL providers",
      fetchAdminLcflSummary(userId),
      [] as AdminLcflProvider[],
    ),
    loadAdmin(
      "Stripe webhook activity",
      fetchAdminWebhookActivity(userId),
      fallbackWebhook,
    ),
  ]);

  const metrics = metricsResult.data;
  const recentOrgs = recentOrgsResult.data;
  const scanErrors = scanErrorsResult.data;
  const drift = driftResult.data;
  const lcfl = lcflResult.data;
  const webhook = webhookResult.data;
  const partialIssues = [
    metricsResult,
    recentOrgsResult,
    scanErrorsResult,
    driftResult,
    lcflResult,
    webhookResult,
  ].filter((result) => result.failed);

  const webhookDrought = webhookDroughtStatus(webhook.last_event_at, Date.now());

  const m = metrics;
  const openCostCoverage = adminCostCoverage({
    knownTotal: m.total_estimated_waste_usd,
    totalCount: m.open_findings,
    withheldCount: m.open_cost_withheld_count,
    unknownCount: m.open_cost_unknown_count,
  });
  const resolvedCostCoverage = adminCostCoverage({
    knownTotal: m.total_saved_usd,
    totalCount: m.resolved_findings,
    withheldCount: m.resolved_cost_withheld_count,
    unknownCount: m.resolved_cost_unknown_count,
  });

  // Inc 12 Task 12.4 — empathetic "Last signup: Nd ago" chip text for
  // the New Orgs (7d) zero-state. Derived from the newest recentOrgs row.
  const lastSignupChip = (() => {
    if (recentOrgs.length === 0) return "No signups yet";
    const newest = recentOrgs[0];
    const daysAgo = Math.max(
      0,
      Math.floor(
        (Date.now() - new Date(newest.created_at).getTime()) / 86_400_000,
      ),
    );
    return daysAgo === 0 ? "Last signup: today" : `Last signup: ${daysAgo}d ago`;
  })();

  const tierColors: Record<string, string> = {
    pro: "bg-severity-low/20 text-severity-low border-severity-low/30",
    enterprise: "bg-severity-medium/20 text-severity-medium border-severity-medium/30",
    credits: "bg-primary/20 text-primary border-primary/30",
    basic: "bg-primary/20 text-primary border-primary/30",
    free: "bg-muted/50 text-muted-foreground border-border",
  };

  return (
    <div className="admin-a11y-scope space-y-6">
      <AdminHeader />

      {partialIssues.length > 0 && (
        <AdminState title="Partial admin data loaded" tone="error">
          Unavailable panel{partialIssues.length === 1 ? "" : "s"}:{" "}
          {partialIssues.map((issue) => issue.label).join(", ")}.
        </AdminState>
      )}

      {/* Revenue — Inc 12 editorial 3-col grid; Credit Revenue (30d)
          folded into the all-time card subtext to preserve the rhythm. */}
      <div>
        <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider mb-3">
          Revenue
        </h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <AdminKPI
            title="MRR"
            value={fmtUSD(m.mrr_usd)}
            icon={TrendingUp}
            subtext={
              m.mrr_source === "stripe"
                ? "Live from active Stripe subscriptions"
                : `Estimated · ${m.tier_enterprise} Enterprise × $${ENTERPRISE_MONTHLY_USD}/mo`
            }
            variant="success"
            animatedNumeric={{ value: m.mrr_usd, prefix: "$" }}
          />
          <AdminKPI
            title="ARR (run-rate)"
            value={fmtUSD(m.arr_usd)}
            icon={DollarSign}
            subtext="MRR × 12"
            animatedNumeric={{ value: m.arr_usd, prefix: "$" }}
          />
          <AdminKPI
            title="Credit Revenue (all-time)"
            value={fmtUSD(m.credit_revenue_all_time_usd)}
            icon={Zap}
            subtext={`${m.total_credits_purchased} credits sold · ${fmtUSD(m.credit_revenue_30d_usd)} in last 30d`}
            animatedNumeric={{ value: m.credit_revenue_all_time_usd, prefix: "$" }}
          />
        </div>
      </div>

      {/* Growth — Inc 12 editorial 3-col grid; 30d signups folded into
          the 7d card subtext so the headline reads as the recent pulse. */}
      <div>
        <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider mb-3">
          Growth
        </h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <AdminKPI
            title="Total Users"
            value={m.total_users < 0 ? "—" : m.total_users.toLocaleString()}
            icon={Users}
            subtext={m.total_users < 0 ? "Clerk unreachable" : "All Clerk-registered users"}
            href="/admin/orgs"
          />
          <AdminKPI
            title="Total Organisations"
            value={m.total_orgs.toLocaleString()}
            icon={Building2}
            subtext="Active licensed orgs"
            href="/admin/orgs"
          />
          <AdminKPI
            title="New Orgs (7d)"
            value={m.new_orgs_7d.toLocaleString()}
            icon={UserPlus}
            subtext={`Past 7 days · ${m.new_orgs_30d} in last 30d`}
            variant={m.new_orgs_7d > 0 ? "success" : "default"}
            zeroState={{ label: lastSignupChip }}
            href="/admin/orgs?sort=created_at"
          />
        </div>
      </div>

      {/* Engagement — Inc 12 cinematic-D moment. FinOpsDebtHero spans two
          columns inside the 4-col grid, leaving room for three sibling
          KPIs at the editorial scale. */}
      <div>
        <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider mb-3">
          Engagement
        </h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <FinOpsDebtHero
            wasteUsd={m.total_estimated_waste_usd}
            savedUsd={m.total_saved_usd}
            wasteCoverage={openCostCoverage}
            savedCoverage={resolvedCostCoverage}
          />
          <AdminKPI
            title="Total Scans"
            value={m.total_scans.toLocaleString()}
            icon={BarChart3}
            subtext={`${m.scans_30d} in last 30d, ${m.scans_7d} in last 7d`}
            href="/admin/orgs"
          />
          <AdminKPI
            title="Active Orgs (30d)"
            value={m.active_orgs_30d.toLocaleString()}
            icon={CheckCircle2}
            subtext={
              m.total_orgs > 0
                ? `${Math.round((m.active_orgs_30d / m.total_orgs) * 100)}% of total`
                : ""
            }
            variant={m.active_orgs_30d > 0 ? "success" : "default"}
            href="/admin/orgs?filter=active"
          />
          <AdminKPI
            title="Open Findings"
            value={m.open_findings.toLocaleString()}
            icon={AlertTriangle}
            subtext={`${m.critical_open} critical, of ${m.total_findings} ever found`}
            variant={m.critical_open > 0 ? "warning" : "default"}
            href="/findings?status=open"
          />
        </div>
      </div>

      {/* Customer mix. Legacy records are folded
          into the Past Due card subtext so the headline emphasizes
          actionable revenue states. */}
      <div>
        <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider mb-3">
          Customer Mix
        </h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <AdminKPI
            title="Enterprise"
            value={m.tier_enterprise.toLocaleString()}
            icon={Crown}
            subtext={fmtUSDPrecise(m.tier_enterprise * ENTERPRISE_MONTHLY_USD) + "/mo at list"}
            variant="success"
            href="/admin/orgs?tier=enterprise"
          />
          <AdminKPI
            title="Credits"
            value={m.tier_credits.toLocaleString()}
            icon={Zap}
            subtext="Per-scan billing"
            href="/admin/orgs?tier=credits"
          />
          <AdminKPI
            title="Past Due"
            value={m.past_due.toLocaleString()}
            icon={AlertTriangle}
            subtext={
              m.past_due > 0
                ? `Payment failed, needs attention · Legacy license records: ${m.tier_free_legacy}`
                : `All current · Legacy license records: ${m.tier_free_legacy}`
            }
            variant={m.past_due > 0 ? "danger" : "default"}
            href="/admin/orgs?filter=past_due"
          />
        </div>
      </div>

      {/* Coupons — Inc 12 Task 12.5: extracted into <CouponTable/> with
          scroll affordance + above-fold first-row preview. */}
      <CouponTable
        rows={m.coupon_breakdown}
        totalRedemptions={m.total_coupon_redemptions}
        totalCreditsGranted={m.credits_granted_by_coupons}
      />

      {/* Founder coupon creator (Batch D mutation) */}
      <CouponCreator />

      {/* Stripe drift indicator */}
      <Card
        className={
          drift && drift.stripe_reachable
            ? drift.in_sync
              ? "border-success/30"
              : "border-warning/40"
            : "border-warning/40"
        }
      >
        {drift && drift.stripe_reachable ? (
          <>
            <CardHeader className="pb-3">
              <CardTitle className="text-base flex items-center gap-2">
                <ShieldAlert
                  aria-hidden="true"
                  className={`h-4 w-4 ${drift.in_sync ? "text-success" : "text-warning"}`}
                />
                Stripe ↔ DB drift
                {drift.in_sync ? (
                  <Badge variant="success" className="ml-2">In sync</Badge>
                ) : (
                  <Badge variant="destructive" className="ml-2">
                    {drift.drift !== undefined && drift.drift > 0 ? "+" : ""}
                    {drift.drift} drift
                  </Badge>
                )}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-2 gap-4 text-sm">
                <div>
                  <p className="text-muted-foreground text-xs uppercase tracking-wider">Stripe active subs</p>
                  <p className="text-2xl font-bold tabular-nums">{drift.stripe_active_subscriptions}</p>
                </div>
                <div>
                  <p className="text-muted-foreground text-xs uppercase tracking-wider">DB active enterprise</p>
                  <p className="text-2xl font-bold tabular-nums">{drift.db_active_enterprise}</p>
                </div>
              </div>
              {!drift.in_sync && (
                <p className="mt-3 text-xs text-warning">
                  Webhook may have missed a delivery. Replay recent Stripe events from the dashboard if drift persists.
                </p>
              )}
            </CardContent>
          </>
        ) : (
          <CardContent className="pt-6">
            <AdminState title="Stripe drift unavailable" tone="error">
              {driftResult.failed
                ? "The admin drift endpoint did not respond."
                : "Stripe was unreachable, so DB/subscription drift cannot be verified here."}
            </AdminState>
          </CardContent>
        )}
      </Card>

      {/* Integrations & LCFL providers (global, read-only) */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <Plug aria-hidden="true" className="h-4 w-4" />
            Integrations &amp; LCFL providers
          </CardTitle>
        </CardHeader>
        <CardContent>
          {lcflResult.failed ? (
            <AdminState title="LCFL provider summary unavailable" tone="error">
              Provider counts could not be loaded from the admin API.
            </AdminState>
          ) : lcfl.length === 0 ? (
            <AdminState title="No LCFL providers configured">
              No integration rows are currently enabled or configured.
            </AdminState>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {lcfl.map((p) => (
                <div
                  key={p.provider}
                  className="flex items-center justify-between rounded-lg border border-border/50 px-3 py-2"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-medium truncate">{p.provider}</span>
                    {p.is_lcfl && (
                      <Badge variant="outline" className="text-[10px]">
                        LCFL
                      </Badge>
                    )}
                  </div>
                  <span className="text-sm tabular-nums text-muted-foreground shrink-0">
                    {p.enabled}/{p.configured} on
                  </span>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Stripe webhook activity — successful events only (failures live in
          metrics/logs, not SQL); a long silence raises the drought alarm. */}
      <Card className={webhookDrought.isDrought ? "border-warning/40" : undefined}>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <Activity
              aria-hidden="true"
              className={`h-4 w-4 ${webhookDrought.isDrought ? "text-warning" : ""}`}
            />
            Stripe webhook activity
            {!webhookDrought.hasEvents ? (
              <Badge variant="outline" className="ml-2">No events yet</Badge>
            ) : webhookDrought.isDrought ? (
              <Badge variant="destructive" className="ml-2">
                Silent {Math.floor(webhookDrought.silenceMs / 3_600_000)}h
              </Badge>
            ) : (
              <Badge variant="success" className="ml-2">Live</Badge>
            )}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {webhookResult.failed ? (
            <AdminState title="Webhook activity unavailable" tone="error">
              Recent Stripe webhook deliveries could not be loaded.
            </AdminState>
          ) : !webhookDrought.hasEvents ? (
            <AdminState title="No Stripe webhook events recorded yet">
              Successful event history is quiet. Failed deliveries live in metrics and logs.
            </AdminState>
          ) : (
            <div className="space-y-3">
              <p className="text-xs text-muted-foreground">
                Last event{" "}
                {webhook.last_event_at
                  ? new Date(webhook.last_event_at).toLocaleString()
                  : "—"}
                {" · "}successful events only (failures are in metrics/logs)
              </p>
              {webhook.type_histogram_7d.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {webhook.type_histogram_7d.map((b) => (
                    <Badge
                      key={b.event_type}
                      variant="outline"
                      className="max-w-full truncate font-mono text-[11px]"
                    >
                      {b.event_type} · {b.count}
                    </Badge>
                  ))}
                </div>
              ) : (
                <AdminState title="No event type histogram yet" className="py-3">
                  Events exist, but no 7-day type counts were returned.
                </AdminState>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Recent signups + scan errors (side-by-side) */}
      <div className="grid gap-6 lg:grid-cols-2">
        {/* Recent signups */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <UserPlus aria-hidden="true" className="h-4 w-4 text-success" />
              Latest Signups
            </CardTitle>
          </CardHeader>
          <CardContent>
            {recentOrgsResult.failed ? (
              <AdminState title="Latest signups unavailable" tone="error">
                Recent organization rows could not be loaded.
              </AdminState>
            ) : recentOrgs.length === 0 ? (
              <AdminState title="No organisations yet">
                New customer signups will appear here as soon as an org is provisioned.
              </AdminState>
            ) : (
              <ul className="space-y-2">
                {recentOrgs.map((o) => (
                  <li key={o.org_id}>
                    <Link
                      href={`/admin/orgs/${o.org_id}`}
                      className="flex items-center justify-between rounded-md border border-border px-3 py-2 hover:bg-muted/50 transition-colors group"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-medium truncate">{o.org_name}</p>
                        <p className="text-xs text-muted-foreground font-mono truncate">{o.org_id}</p>
                      </div>
                      <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
                        <Badge
                          variant="outline"
                          className={tierColors[o.tier] || tierColors.free}
                        >
                          {tierLabel(o.tier)}
                        </Badge>
                        <span className="text-xs text-muted-foreground tabular-nums">
                          {new Date(o.created_at).toLocaleDateString()}
                        </span>
                        <ArrowRight aria-hidden="true" className="h-3.5 w-3.5 text-muted-foreground group-hover:text-foreground" />
                      </div>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        {/* Recent scan errors */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <AlertTriangle
                aria-hidden="true"
                className={`h-4 w-4 ${scanErrors.length > 0 ? "text-warning" : "text-muted-foreground"}`}
              />
              Recent Scan Failures
              {scanErrors.length > 0 && (
                <Badge variant="outline" className="ml-2">
                  {scanErrors.length}
                </Badge>
              )}
            </CardTitle>
          </CardHeader>
          <CardContent>
            {scanErrorsResult.failed ? (
              <AdminState title="Scan failure feed unavailable" tone="error">
                Recent parser/upload failures could not be loaded.
              </AdminState>
            ) : scanErrors.length === 0 ? (
              <AdminState title="No failures recorded">
                Upload and parser failures will be listed here when the API records them.
              </AdminState>
            ) : (
              <ul className="space-y-2 max-h-96 overflow-y-auto">
                {scanErrors.map((e) => (
                  <li
                    key={e.id}
                    className="rounded-md border border-warning/20 bg-warning/5 px-3 py-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <code className="max-w-full truncate text-xs font-mono">{e.error_type}</code>
                      <span className="text-xs text-muted-foreground tabular-nums">
                        {new Date(e.created_at).toLocaleString()}
                      </span>
                    </div>
                    <p className="text-xs text-muted-foreground mt-1 truncate">
                      {e.repository || "(no repo)"} · {e.org_id.slice(0, 14)}…
                    </p>
                    <p className="text-xs mt-1 line-clamp-2">{e.error_message}</p>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Top 5 orgs (now clickable → drill-down) */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <TrendingUp className="h-4 w-4" />
            Top 5 Most Active Organisations
          </CardTitle>
          <p className="text-xs text-muted-foreground">
            Ranked by scan activity; cost values reflect available estimates.
          </p>
        </CardHeader>
        <CardContent>
          {metricsResult.failed ? (
            <AdminState title="Top organisations unavailable" tone="error">
              Scan activity rankings could not be loaded from the admin metrics API.
            </AdminState>
          ) : m.top_orgs.length === 0 ? (
            <AdminState title="No active organisations yet">
              Scan volume rankings will appear after customer uploads begin.
            </AdminState>
          ) : (
            <div className="space-y-3">
              {m.top_orgs.map((org, i) => (
                <Link
                  key={org.org_id}
                  href={`/admin/orgs/${org.org_id}`}
                  data-testid="admin-top-org-row"
                  className="group flex flex-col gap-3 rounded-lg border border-border p-4 transition-colors hover:bg-muted/50 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex min-w-0 items-center gap-4">
                    <span className="w-6 shrink-0 text-lg font-bold text-muted-foreground">
                      {i + 1}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate font-mono text-sm">{org.org_id}</p>
                      <Badge
                        variant="outline"
                        className={tierColors[org.tier] || tierColors.free}
                      >
                        {org.tier.toUpperCase()}
                      </Badge>
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-3 text-left sm:text-right">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold">{org.scan_count} scans</p>
                      <p
                        data-testid="admin-top-org-cost"
                        className="text-xs text-muted-foreground"
                      >
                        <AdminTopOrgCostValue org={org} />
                      </p>
                    </div>
                    <ArrowRight aria-hidden="true" className="h-4 w-4 text-muted-foreground group-hover:text-foreground" />
                  </div>
                </Link>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

// rank=56: wrap the render in a top-level try/catch so a downstream
// component throw or a sudden RSC error keeps the Super Admin shell
// visible with the skeleton fallback instead of bubbling into
// app/(dashboard)/error.tsx. Mirrors the settings/page.tsx +
// findings/[id]/page.tsx pattern landed in a3160aaf4.
export default async function AdminPage() {
  try {
    return await renderAdminPage();
  } catch {
    return <AdminFallback />;
  }
}
