export const dynamic = "force-dynamic";

import { notFound } from "next/navigation";
import {
  AlertTriangle,
  BarChart3,
  Building2,
  CheckCircle2,
  Crown,
  DollarSign,
  Gift,
  TrendingUp,
  UserPlus,
  Users,
  Zap,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { KPI } from "@/components/ui/kpi";
import { Badge } from "@/components/ui/badge";
import { fetchAdminMetrics, type AdminMetrics } from "@/lib/api";

const ADMIN_USER_ID = process.env.ADMIN_USER_ID;

async function getClerkUserId(): Promise<string | null> {
  const clerkKey = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;
  if (!clerkKey || !clerkKey.startsWith("pk_")) {
    return ADMIN_USER_ID === "dev" ? "dev" : null;
  }
  const { auth } = await import("@clerk/nextjs/server");
  const session = await auth();
  return session.userId ?? null;
}

const fmtUSD = (n: number) =>
  n >= 1000
    ? `$${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k`
    : `$${n.toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
const fmtUSDPrecise = (n: number) =>
  `$${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default async function AdminPage() {
  const userId = await getClerkUserId();
  if (!userId || !ADMIN_USER_ID || userId !== ADMIN_USER_ID) {
    notFound();
  }

  let metrics: AdminMetrics | null = null;
  try {
    metrics = await fetchAdminMetrics(userId);
  } catch {
    // API unreachable — render zeros
  }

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

      {/* Revenue */}
      <div>
        <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider mb-3">
          Revenue
        </h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <KPI
            title="MRR"
            value={fmtUSD(m.mrr_usd)}
            icon={TrendingUp}
            subtext={`${m.tier_enterprise} Enterprise × $800/mo`}
            variant="success"
          />
          <KPI
            title="ARR (run-rate)"
            value={fmtUSD(m.arr_usd)}
            icon={DollarSign}
            subtext="MRR × 12"
          />
          <KPI
            title="Credit Revenue (all-time)"
            value={fmtUSD(m.credit_revenue_all_time_usd)}
            icon={Zap}
            subtext={`${m.total_credits_purchased} credits sold`}
          />
          <KPI
            title="Credit Revenue (30d)"
            value={fmtUSD(m.credit_revenue_30d_usd)}
            icon={Zap}
            subtext="Last 30 days"
          />
        </div>
      </div>

      {/* Growth */}
      <div>
        <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider mb-3">
          Growth
        </h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <KPI
            title="Total Users"
            value={m.total_users < 0 ? "—" : m.total_users.toLocaleString()}
            icon={Users}
            subtext={m.total_users < 0 ? "Clerk unreachable" : "All Clerk-registered users"}
          />
          <KPI
            title="Total Organisations"
            value={m.total_orgs.toLocaleString()}
            icon={Building2}
            subtext="Active licensed orgs"
          />
          <KPI
            title="New Orgs (7d)"
            value={m.new_orgs_7d.toLocaleString()}
            icon={UserPlus}
            subtext="Past 7 days"
            variant={m.new_orgs_7d > 0 ? "success" : "default"}
          />
          <KPI
            title="New Orgs (30d)"
            value={m.new_orgs_30d.toLocaleString()}
            icon={UserPlus}
            subtext="Past 30 days"
          />
        </div>
      </div>

      {/* Engagement */}
      <div>
        <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider mb-3">
          Engagement
        </h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <KPI
            title="Total Scans"
            value={m.total_scans.toLocaleString()}
            icon={BarChart3}
            subtext={`${m.scans_30d} in last 30d, ${m.scans_7d} in last 7d`}
          />
          <KPI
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
          <KPI
            title="Open Findings"
            value={m.open_findings.toLocaleString()}
            icon={AlertTriangle}
            subtext={`${m.critical_open} critical, of ${m.total_findings} ever found`}
            variant={m.critical_open > 0 ? "warning" : "default"}
          />
          <KPI
            title="FinOps Debt Detected"
            value={fmtUSD(m.total_estimated_waste_usd)}
            icon={DollarSign}
            subtext={`$${m.total_saved_usd.toLocaleString()} resolved → savings`}
            variant="danger"
          />
        </div>
      </div>

      {/* Customer mix */}
      <div>
        <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider mb-3">
          Customer Mix
        </h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <KPI
            title="Enterprise"
            value={m.tier_enterprise.toLocaleString()}
            icon={Crown}
            subtext={fmtUSDPrecise(m.tier_enterprise * 800) + "/mo"}
            variant="success"
          />
          <KPI
            title="Credits (Pay-as-you-Go)"
            value={m.tier_credits.toLocaleString()}
            icon={Zap}
            subtext="Per-scan billing"
          />
          <KPI
            title="Legacy / Free"
            value={m.tier_free_legacy.toLocaleString()}
            icon={Building2}
            subtext="Pre-launch grandfathered"
          />
          <KPI
            title="Past Due"
            value={m.past_due.toLocaleString()}
            icon={AlertTriangle}
            subtext={m.past_due > 0 ? "Payment failed — needs attention" : "All current"}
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

      {/* Top 5 orgs */}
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
                <div
                  key={org.org_id}
                  className="flex items-center justify-between rounded-lg border border-border p-4"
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
                  <div className="text-right">
                    <p className="text-sm font-semibold">{org.scan_count} scans</p>
                    <p className="text-xs text-muted-foreground">
                      ${org.total_cost.toLocaleString()}/mo waste detected
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
