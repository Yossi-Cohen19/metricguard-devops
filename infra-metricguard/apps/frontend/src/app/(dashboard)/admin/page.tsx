export const dynamic = "force-dynamic";

import Link from "next/link";
import { notFound } from "next/navigation";
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  Building2,
  CheckCircle2,
  Crown,
  DollarSign,
  Gift,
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
import { ENTERPRISE_MONTHLY_USD } from "@/lib/pricing";
import {
  fetchAdminMetrics,
  fetchAdminRecentOrgs,
  fetchAdminScanErrors,
  fetchAdminStripeDrift,
  type AdminMetrics,
  type AdminRecentOrg,
  type AdminScanError,
  type AdminStripeDrift,
} from "@/lib/api";
import { getAdminUserId } from "@/lib/admin-auth";

const fmtUSD = (n: number) =>
  n >= 1000
    ? `$${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k`
    : `$${n.toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
const fmtUSDPrecise = (n: number) =>
  `$${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function AdminFallback() {
  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <Crown aria-hidden="true" className="h-6 w-6 text-severity-medium" />
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Super Admin</h1>
          <p className="text-sm text-muted-foreground">
            KPI feed temporarily unavailable. Refresh in a moment.
          </p>
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="h-24 rounded-lg border bg-muted/20" />
        <div className="h-24 rounded-lg border bg-muted/20" />
        <div className="h-24 rounded-lg border bg-muted/20" />
        <div className="h-24 rounded-lg border bg-muted/20" />
      </div>
    </div>
  );
}

async function renderAdminPage() {
  const userId = await getAdminUserId();
  if (!userId) {
    notFound();
  }

  // Fetch all five admin endpoints in parallel; any individual failure falls
  // back to a sensible empty value so the rest of the page still renders.
  const [metrics, recentOrgs, scanErrors, drift] = await Promise.all([
    fetchAdminMetrics(userId).catch(() => null as AdminMetrics | null),
    fetchAdminRecentOrgs(userId, 10).catch(() => [] as AdminRecentOrg[]),
    fetchAdminScanErrors(userId, 20).catch(() => [] as AdminScanError[]),
    fetchAdminStripeDrift(userId).catch(() => null as AdminStripeDrift | null),
  ]);

  const m: AdminMetrics =
    metrics ?? {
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
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <Crown aria-hidden="true" className="h-6 w-6 text-severity-medium" />
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Super Admin</h1>
          <p className="text-sm text-muted-foreground">
            Founder-only platform metrics: revenue, growth, engagement, FinOps impact.
          </p>
        </div>
      </div>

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
            subtext={`${m.tier_enterprise} Enterprise × $${ENTERPRISE_MONTHLY_USD}/mo`}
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
          />
          <AdminKPI
            title="Total Organisations"
            value={m.total_orgs.toLocaleString()}
            icon={Building2}
            subtext="Active licensed orgs"
          />
          <AdminKPI
            title="New Orgs (7d)"
            value={m.new_orgs_7d.toLocaleString()}
            icon={UserPlus}
            subtext={`Past 7 days · ${m.new_orgs_30d} in last 30d`}
            variant={m.new_orgs_7d > 0 ? "success" : "default"}
            zeroState={{ label: lastSignupChip }}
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
          />
          <AdminKPI
            title="Total Scans"
            value={m.total_scans.toLocaleString()}
            icon={BarChart3}
            subtext={`${m.scans_30d} in last 30d, ${m.scans_7d} in last 7d`}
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
          />
          <AdminKPI
            title="Open Findings"
            value={m.open_findings.toLocaleString()}
            icon={AlertTriangle}
            subtext={`${m.critical_open} critical, of ${m.total_findings} ever found`}
            variant={m.critical_open > 0 ? "warning" : "default"}
          />
        </div>
      </div>

      {/* Customer mix — Inc 12 editorial 3-col grid; Legacy/Free folded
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
            subtext={fmtUSDPrecise(m.tier_enterprise * 800) + "/mo"}
            variant="success"
          />
          <AdminKPI
            title="Credits (Pay-as-you-Go)"
            value={m.tier_credits.toLocaleString()}
            icon={Zap}
            subtext="Per-scan billing"
          />
          <AdminKPI
            title="Past Due"
            value={m.past_due.toLocaleString()}
            icon={AlertTriangle}
            subtext={
              m.past_due > 0
                ? `Payment failed — needs attention · Legacy/Free: ${m.tier_free_legacy}`
                : `All current · Legacy/Free: ${m.tier_free_legacy}`
            }
            variant={m.past_due > 0 ? "danger" : "default"}
          />
        </div>
      </div>

      {/* Coupons */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <Gift aria-hidden="true" className="h-4 w-4 text-primary" />
            Coupon Redemptions
          </CardTitle>
          <span className="text-xs text-muted-foreground">
            {m.total_coupon_redemptions} total · {m.credits_granted_by_coupons} credits granted
          </span>
        </CardHeader>
        <CardContent>
          {m.coupon_breakdown.length === 0 ? (
            <p className="text-sm text-muted-foreground py-4 text-center">
              No coupons defined yet.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-xs uppercase tracking-wider text-muted-foreground">
                    <th className="text-left font-medium pb-2">Code</th>
                    <th className="text-right font-medium pb-2">Credits / use</th>
                    <th className="text-right font-medium pb-2">Redeemed</th>
                    <th className="text-right font-medium pb-2">Granted</th>
                    <th className="text-left font-medium pb-2 pl-4">Status</th>
                    <th className="text-left font-medium pb-2 pl-4">Expires</th>
                  </tr>
                </thead>
                <tbody>
                  {m.coupon_breakdown.map((c) => (
                    <tr key={c.code} className="border-b border-border/50">
                      <td className="py-3 font-mono text-xs">{c.code}</td>
                      <td className="py-3 text-right tabular-nums">{c.credits_per_use}</td>
                      <td className="py-3 text-right tabular-nums font-semibold">{c.redeemed}</td>
                      <td className="py-3 text-right tabular-nums">{c.credits_granted}</td>
                      <td className="py-3 pl-4">
                        {c.expired ? (
                          <Badge variant="outline" className="border-muted-foreground/30 text-muted-foreground">
                            Expired
                          </Badge>
                        ) : c.active ? (
                          <Badge variant="success">Active</Badge>
                        ) : (
                          <Badge variant="outline">Disabled</Badge>
                        )}
                      </td>
                      <td className="py-3 pl-4 text-xs text-muted-foreground">
                        {new Date(c.expires_at).toLocaleDateString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Stripe drift indicator */}
      {drift && drift.stripe_reachable && (
        <Card className={drift.in_sync ? "border-success/30" : "border-warning/40"}>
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
        </Card>
      )}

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
            {recentOrgs.length === 0 ? (
              <p className="text-sm text-muted-foreground py-4 text-center">
                No organisations yet.
              </p>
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
                      <div className="flex items-center gap-2 shrink-0">
                        <Badge
                          variant="outline"
                          className={tierColors[o.tier] || tierColors.free}
                        >
                          {o.tier}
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
            {scanErrors.length === 0 ? (
              <p className="text-sm text-muted-foreground py-4 text-center">
                No failures recorded. 🎉
              </p>
            ) : (
              <ul className="space-y-2 max-h-96 overflow-y-auto">
                {scanErrors.map((e) => (
                  <li
                    key={e.id}
                    className="rounded-md border border-warning/20 bg-warning/5 px-3 py-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <code className="text-xs font-mono">{e.error_type}</code>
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
        </CardHeader>
        <CardContent>
          {m.top_orgs.length === 0 ? (
            <p className="text-sm text-muted-foreground py-4 text-center">
              No organizations yet.
            </p>
          ) : (
            <div className="space-y-3">
              {m.top_orgs.map((org, i) => (
                <Link
                  key={org.org_id}
                  href={`/admin/orgs/${org.org_id}`}
                  className="flex items-center justify-between rounded-lg border border-border p-4 hover:bg-muted/50 transition-colors group"
                >
                  <div className="flex items-center gap-4">
                    <span className="text-lg font-bold text-muted-foreground w-6">
                      {i + 1}
                    </span>
                    <div>
                      <p className="font-mono text-sm">{org.org_id}</p>
                      <Badge
                        variant="outline"
                        className={tierColors[org.tier] || tierColors.free}
                      >
                        {org.tier.toUpperCase()}
                      </Badge>
                    </div>
                  </div>
                  <div className="text-right flex items-center gap-3">
                    <div>
                      <p className="text-sm font-semibold">{org.scan_count} scans</p>
                      <p className="text-xs text-muted-foreground">
                        ${org.total_cost.toLocaleString()}/mo waste detected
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
