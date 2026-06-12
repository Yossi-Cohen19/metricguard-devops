import Link from "next/link";
import { Activity, ArrowRight, Gauge, Route, ShieldCheck } from "lucide-react";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import type { FinOpsOverview, FindingSummary } from "@/lib/api";

function formatUsd(value: number): string {
  return `$${Math.round(value).toLocaleString("en-US")}`;
}

function formatPercent(value: number): string {
  return `${Math.round(value * 100)}%`;
}

function CleanPosturePulse() {
  return (
    <span
      data-testid="overview-clean-posture-pulse"
      className="relative inline-flex h-2.5 w-2.5 items-center justify-center"
      aria-hidden="true"
    >
      <span className="absolute h-full w-full animate-ping rounded-full bg-[hsl(var(--mg-ok))]/55" />
      <span className="relative h-2 w-2 rounded-full bg-[hsl(var(--mg-ok))] shadow-[0_0_16px_hsl(var(--mg-ok)/0.8)]" />
    </span>
  );
}

export function OverviewExecutiveBrief({
  overview,
  findings,
}: {
  overview: FinOpsOverview;
  findings: FindingSummary[];
}) {
  const topFinding = [...findings].sort(
    (a, b) => (b.estimated_monthly_cost ?? 0) - (a.estimated_monthly_cost ?? 0),
  )[0];
  const topCost = topFinding?.estimated_monthly_cost ?? 0;
  const policyReady = overview.policy_pass_rate > 0;
  const hasWaste = overview.total_estimated_cost > 0;
  const nextHref = findings.length > 0 ? `/findings/${topFinding!.id}` : "/settings#license-key";
  const nextLabel = findings.length > 0 ? "Open highest ROI finding" : "Wire the next CI scan";
  const pulseTone =
    overview.open_findings_count > 0
      ? "border-severity-critical/35 bg-severity-critical/10 text-severity-critical"
      : "border-severity-resolved/35 bg-severity-resolved/10 text-severity-resolved";

  const cells = [
    {
      label: hasWaste ? "At-risk portfolio" : "Clean Scan Posture",
      value: formatUsd(overview.total_estimated_cost),
      helper:
        overview.open_findings_count > 0
          ? `${overview.open_findings_count} active findings from uploaded scans`
          : "No active waste in the current uploaded scan set",
      icon: Gauge,
      tone: hasWaste ? "text-[hsl(var(--mg-danger))]" : "text-neutral-100",
      cleanPulse: !hasWaste,
    },
    {
      label: "Largest single label",
      value: topCost > 0 ? `${formatUsd(topCost)}/mo` : "Clean",
      helper: topFinding ? `${topFinding.repository} · ${topFinding.rule_id}` : "No active label waste in uploaded scans",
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
      <div className="grid gap-3 lg:grid-cols-[1fr_1fr_1fr_auto]">
        {cells.map((cell) => {
          const Icon = cell.icon;
          return (
            <Card
              key={cell.label}
              className="border-border/80 bg-card/70 p-4 shadow-[0_14px_50px_rgba(15,23,42,0.14)] backdrop-blur"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                    {"cleanPulse" in cell && cell.cleanPulse ? <CleanPosturePulse /> : null}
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

        <Card className="relative flex min-h-[132px] min-w-[220px] flex-col justify-between overflow-hidden border-border/80 bg-card/70 p-4 shadow-[0_14px_50px_rgba(15,23,42,0.14)] backdrop-blur">
          <div
            aria-hidden="true"
            className={cn(
              "absolute right-4 top-4 flex h-14 w-14 items-center justify-center rounded-full border",
              pulseTone,
            )}
          >
            <span className="absolute h-10 w-10 rounded-full border border-current/35" />
            <span className="absolute h-7 w-7 rounded-full border border-current/45" />
            <span className="h-2 w-2 rounded-full bg-current shadow-[0_0_18px_currentColor]" />
          </div>
          <div>
            <p className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
              <Activity aria-hidden="true" className="h-3 w-3" />
              Live pulse
            </p>
            <p className="mt-2 max-w-[11rem] text-sm font-semibold">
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
