export const dynamic = "force-dynamic";

import { notFound } from "next/navigation";
import {
  Building2,
  BarChart3,
  Crown,
  TrendingUp,
  DollarSign,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { fetchAdminMetrics, type AdminMetrics } from "@/lib/api";

const ADMIN_USER_ID = process.env.ADMIN_USER_ID;

async function getClerkUserId(): Promise<string | null> {
  const clerkKey = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;
  if (!clerkKey || !clerkKey.startsWith("pk_")) {
    // Local dev: allow access if ADMIN_USER_ID is set to "dev"
    return ADMIN_USER_ID === "dev" ? "dev" : null;
  }
  const { auth } = await import("@clerk/nextjs/server");
  const session = await auth();
  return session.userId ?? null;
}

export default async function AdminPage() {
  const userId = await getClerkUserId();

  // Hard gate: only the founder can access this page
  if (!userId || !ADMIN_USER_ID || userId !== ADMIN_USER_ID) {
    notFound();
  }

  let metrics: AdminMetrics | null = null;
  try {
    metrics = await fetchAdminMetrics(userId);
  } catch {
    // API might be unreachable — show page with zeros
  }

  const data = metrics ?? { total_orgs: 0, total_scans: 0, top_orgs: [] };

  const tierColors: Record<string, string> = {
    pro: "bg-violet-500/20 text-violet-400 border-violet-500/30",
    enterprise: "bg-amber-500/20 text-amber-400 border-amber-500/30",
    free: "bg-zinc-500/20 text-zinc-400 border-zinc-500/30",
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center gap-3">
        <Crown className="h-6 w-6 text-amber-400" />
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Super Admin</h1>
          <p className="text-sm text-muted-foreground">
            Platform-wide metrics and organization overview.
          </p>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Card className="border-violet-500/20">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Total Organizations
            </CardTitle>
            <Building2 className="h-4 w-4 text-violet-400" />
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-bold">{data.total_orgs}</div>
            <p className="text-xs text-muted-foreground mt-1">
              Active licensed orgs
            </p>
          </CardContent>
        </Card>

        <Card className="border-blue-500/20">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Total Scans Processed
            </CardTitle>
            <BarChart3 className="h-4 w-4 text-blue-400" />
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-bold">
              {data.total_scans.toLocaleString()}
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              All-time SARIF uploads
            </p>
          </CardContent>
        </Card>

        <Card className="border-green-500/20">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Total FinOps Impact
            </CardTitle>
            <DollarSign className="h-4 w-4 text-green-400" />
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-bold">
              $
              {data.top_orgs
                .reduce((sum, o) => sum + o.total_cost, 0)
                .toLocaleString(undefined, {
                  minimumFractionDigits: 0,
                  maximumFractionDigits: 0,
                })}
              <span className="text-lg font-normal text-muted-foreground">
                /mo
              </span>
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              Active waste across all orgs
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Top 5 Orgs */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <TrendingUp className="h-4 w-4" />
            Top 5 Most Active Organizations
          </CardTitle>
        </CardHeader>
        <CardContent>
          {data.top_orgs.length === 0 ? (
            <p className="text-sm text-muted-foreground py-4 text-center">
              No organizations yet.
            </p>
          ) : (
            <div className="space-y-3">
              {data.top_orgs.map((org, i) => (
                <div
                  key={org.org_id}
                  className="flex items-center justify-between rounded-lg border border-[hsl(var(--border))] p-4"
                >
                  <div className="flex items-center gap-4">
                    <span className="text-lg font-bold text-muted-foreground w-6">
                      {i + 1}
                    </span>
                    <div>
                      <p className="font-mono text-sm">{org.org_id}</p>
                      <Badge
                        variant="outline"
                        className={
                          tierColors[org.tier] || tierColors.free
                        }
                      >
                        {org.tier.toUpperCase()}
                      </Badge>
                    </div>
                  </div>
                  <div className="text-right">
                    <p className="text-sm font-semibold">
                      {org.scan_count} scans
                    </p>
                    <p className="text-xs text-muted-foreground">
                      ${org.total_cost.toLocaleString()}/mo waste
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
