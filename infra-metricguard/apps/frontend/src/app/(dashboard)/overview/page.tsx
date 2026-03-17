export const dynamic = "force-dynamic";

import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  CheckCircle2,
  Download,
  GitBranch,
  Shield,
  Zap,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { SavingsCard } from "@/components/dashboard/savings-card";
import { SecurityScore } from "@/components/dashboard/security-score";
import { CostImpactChart } from "@/components/dashboard/cost-impact-chart";
import { HotspotChart } from "@/components/dashboard/hotspot-chart";
import { SeverityDonut } from "@/components/dashboard/severity-donut";
import { LiveActivity } from "@/components/dashboard/live-activity";
import { OverviewAnimations, AnimateSection } from "@/components/dashboard/overview-animations";
import { safeAuth } from "@/lib/auth-helper";

const finopsData = { totalCost: 4_280, potentialSavings: 4_280, resolvedSavings: 1_740 };

const stats = [
  { title: "Total Scans", value: "1,247", change: "+12%", trend: "up" as const, icon: Shield },
  { title: "Open Findings", value: "23", change: "-18%", trend: "down" as const, icon: AlertTriangle },
  { title: "Resolved", value: "184", change: "+34%", trend: "up" as const, icon: CheckCircle2 },
  { title: "Repositories", value: "12", change: "", trend: "neutral" as const, icon: GitBranch },
  { title: "Avg Confidence", value: "87%", change: "v3 DFA", trend: "up" as const, icon: Zap },
];

const hotspotData = [
  { repository: "billing-service", critical_count: 5, high_count: 8, estimated_cost: 1420 },
  { repository: "data-pipeline", critical_count: 3, high_count: 6, estimated_cost: 980 },
  { repository: "user-service", critical_count: 2, high_count: 5, estimated_cost: 720 },
  { repository: "api-gateway", critical_count: 1, high_count: 4, estimated_cost: 540 },
  { repository: "order-service", critical_count: 2, high_count: 2, estimated_cost: 380 },
  { repository: "payment-service", critical_count: 0, high_count: 3, estimated_cost: 240 },
];

export default async function OverviewPage() {
  const { orgRole } = await safeAuth();

  return (
    <OverviewAnimations>
      <div className="space-y-6">
        <AnimateSection delay={0}>
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-2xl font-bold tracking-tight">Overview</h1>
              <p className="text-sm text-muted-foreground">
                FinOps impact, security posture, and cardinality risk.
              </p>
            </div>
            <Button variant="outline" size="sm" className="gap-2">
              <Download className="h-3.5 w-3.5" />
              Export PDF Report
            </Button>
          </div>
        </AnimateSection>

        <AnimateSection delay={0.08}>
          <div className="grid gap-6 lg:grid-cols-5">
            <Card className="lg:col-span-2 mesh-gradient">
              <CardContent className="flex items-center justify-center py-8">
                <SecurityScore score={78} trend={5} />
              </CardContent>
            </Card>
            <div className="lg:col-span-3">
              <SavingsCard
                totalCost={finopsData.totalCost}
                potentialSavings={finopsData.potentialSavings}
                resolvedSavings={finopsData.resolvedSavings}
              />
            </div>
          </div>
        </AnimateSection>

        <AnimateSection delay={0.16}>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            {stats.map((stat) => (
              <Card key={stat.title} className="glass">
                <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                  <CardTitle className="text-sm font-medium text-muted-foreground">{stat.title}</CardTitle>
                  <stat.icon className="h-4 w-4 text-muted-foreground" />
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold">{stat.value}</div>
                  {stat.change && (
                    <p className="mt-1 flex items-center gap-1 text-xs">
                      {stat.trend === "up" && <ArrowUpRight className="h-3 w-3 text-success" />}
                      {stat.trend === "down" && <ArrowDownRight className="h-3 w-3 text-success" />}
                      <span className={stat.trend === "neutral" ? "text-muted-foreground" : "text-success"}>
                        {stat.change}
                      </span>
                      {stat.trend !== "neutral" && <span className="text-muted-foreground">from last month</span>}
                    </p>
                  )}
                </CardContent>
              </Card>
            ))}
          </div>
        </AnimateSection>

        <AnimateSection delay={0.24}>
          <div className="grid gap-6 lg:grid-cols-5">
            <Card className="lg:col-span-3">
              <CardHeader>
                <CardTitle className="text-base">Infrastructure Cost Impact (30d)</CardTitle>
                <p className="text-xs text-muted-foreground">Active waste vs. savings achieved over time</p>
              </CardHeader>
              <CardContent><CostImpactChart /></CardContent>
            </Card>
            <Card className="lg:col-span-2">
              <CardHeader><CardTitle className="text-base">Findings by Severity</CardTitle></CardHeader>
              <CardContent><SeverityDonut /></CardContent>
            </Card>
          </div>
        </AnimateSection>

        <AnimateSection delay={0.32}>
          <div className="grid gap-6 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle className="text-base">Cardinality Hotspots</CardTitle>
                <p className="text-xs text-muted-foreground">Repositories with highest cardinality risk</p>
              </CardHeader>
              <CardContent><HotspotChart data={hotspotData} /></CardContent>
            </Card>
            <Card className="glass">
              <CardContent className="pt-6">
                <LiveActivity />
              </CardContent>
            </Card>
          </div>
        </AnimateSection>
      </div>
    </OverviewAnimations>
  );
}
