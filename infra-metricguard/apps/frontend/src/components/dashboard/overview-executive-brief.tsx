import Link from "next/link";
import { ArrowRight, BadgeCheck, Gauge, Route, ShieldCheck } from "lucide-react";
import { Card } from "@/components/ui/card";
import type { FinOpsOverview, FindingSummary } from "@/lib/api";

function formatUsd(value: number): string {
  return `$${Math.round(value).toLocaleString("en-US")}`;
}

function formatPercent(value: number): string {
  return `${Math.round(value * 100)}%`;
}

export function OverviewExecutiveBrief({
  overview,
  findings,
  syntheticHero,
}: {
  overview: FinOpsOverview;
  findings: FindingSummary[];
  syntheticHero: boolean;
}) {
  const topFinding = [...findings].sort(
    (a, b) => (b.estimated_monthly_cost ?? 0) - (a.estimated_monthly_cost ?? 0),
  )[0];
  const topCost = topFinding?.estimated_monthly_cost ?? 0;
  const policyReady = overview.total_scans > 0 || overview.policy_pass_rate > 0;
  const nextHref = findings.length > 0 ? `/findings/${topFinding!.id}` : "/docs/cli#how-to-scan";
  const nextLabel = findings.length > 0 ? "Open highest ROI finding" : "Wire the next CI scan";

  const cells = [
    {
      label: "At-risk portfolio",
      value: formatUsd(overview.total_estimated_cost),
      helper:
        overview.open_findings_count > 0
          ? `${overview.open_findings_count} active findings from uploaded scans`
          : "No active waste in the current uploaded scan set",
      icon: Gauge,
      tone: overview.total_estimated_cost > 0 ? "text-[hsl(var(--mg-danger))]" : "text-[hsl(var(--mg-ok))]",
    },
    {
      label: "Largest single label",
      value: topCost > 0 ? `${formatUsd(topCost)}/mo` : "Clean",
      helper: topFinding ? `${topFinding.repository} · ${topFinding.rule_id}` : "The X-ray above is a demo incident preview",
      icon: Route,
      tone: topCost > 0 ? "text-[hsl(var(--mg-danger))]" : "text-[hsl(var(--mg-info))]",
    },
    {
      label: "Policy gate",
      value: policyReady ? formatPercent(overview.policy_pass_rate) : "Not armed",
      helper: policyReady ? "Pass rate from the latest uploaded policy checks" : "Add metricguard-policy.yml to turn scans into gates",
      icon: ShieldCheck,
      tone: overview.policy_pass_rate >= 0.8 ? "text-[hsl(var(--mg-ok))]" : "text-[hsl(var(--mg-warn))]",
    },
  ];

  return (
    <section aria-label="Executive FinOps brief" className="space-y-3">
      {syntheticHero && (
        <Card className="border-[hsl(var(--mg-info)/0.25)] bg-[hsl(var(--mg-info)/0.06)] p-4">
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div className="flex items-start gap-3">
              <BadgeCheck
                aria-hidden="true"
                className="mt-0.5 h-5 w-5 shrink-0 text-[hsl(var(--mg-info))]"
              />
              <div>
                <p className="text-sm font-semibold">Your uploaded scans are clean right now.</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  The source-to-sink X-ray is marked demo data so buyers can still see the
                  incident workflow before a real finding appears.
                </p>
              </div>
            </div>
            <Link
              href="/findings"
              className="inline-flex shrink-0 items-center gap-1.5 text-sm font-medium text-primary hover:underline"
            >
              Review findings state
              <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
            </Link>
          </div>
        </Card>
      )}

      <div className="grid gap-3 lg:grid-cols-[1fr_1fr_1fr_auto]">
        {cells.map((cell) => {
          const Icon = cell.icon;
          return (
            <Card key={cell.label} className="p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                    {cell.label}
                  </p>
                  <p className={`mt-2 text-2xl font-bold tabular-nums ${cell.tone}`}>
                    {cell.value}
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                    {cell.helper}
                  </p>
                </div>
                <Icon aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground" />
              </div>
            </Card>
          );
        })}

        <Card className="flex min-h-[132px] flex-col justify-between p-4">
          <div>
            <p className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
              Next control
            </p>
            <p className="mt-2 text-sm font-semibold">
              {findings.length > 0 ? "Stop the most expensive merge first" : "Keep CI producing evidence"}
            </p>
          </div>
          <Link
            href={nextHref}
            className="mt-4 inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline"
          >
            {nextLabel}
            <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
          </Link>
        </Card>
      </div>
    </section>
  );
}
