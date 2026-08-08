import Link from "next/link";
import { Activity, ArrowRight, Gauge, Route, ShieldCheck } from "lucide-react";
import { Card } from "@/components/ui/card";
import type { FinOpsOverview, FindingSummary } from "@/lib/api";
import { estimateSourceTone, type EstimateSource } from "@/lib/impact-methodology";
import { cn } from "@/lib/utils";
import {
  costCoverage,
  overviewCostCoverage,
} from "@/lib/findings/cost-state";
import { CostEstimateValue } from "@/components/findings/cost-estimate-value";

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

function sourceSummary(findings: FindingSummary[]): { source: EstimateSource; label: string } {
  const counts = findings.reduce(
    (acc, finding) => {
      const source = finding.display_estimate_source ?? "default";
      acc[source] += 1;
      return acc;
    },
    { default: 0, customized: 0, observed: 0, withheld: 0 } as Record<EstimateSource, number>,
  );
  const sources = (Object.keys(counts) as EstimateSource[]).filter((source) => counts[source] > 0);
  if (sources.length > 1) {
    const dominant = [...sources].sort((a, b) => counts[b] - counts[a])[0] ?? "default";
    return { source: dominant, label: "Mixed estimate sources" };
  }
  if (counts.observed > 0) return { source: "observed", label: "Live telemetry observed" };
  if (counts.customized > 0) {
    return { source: "customized", label: "Estimates customized to your scale profile" };
  }
  if (counts.withheld > 0) {
    return { source: "withheld", label: "Series estimates withheld" };
  }
  return { source: "default", label: "Default estimates" };
}

export function OverviewExecutiveBrief({
  overview,
  findings,
}: {
  overview: FinOpsOverview;
  findings: FindingSummary[];
}) {
  const topFinding = [...findings].sort((a, b) => {
    const aCoverage = costCoverage(a);
    const bCoverage = costCoverage(b);
    if (bCoverage.knownTotal !== aCoverage.knownTotal) {
      return bCoverage.knownTotal - aCoverage.knownTotal;
    }
    return bCoverage.knownCount - aCoverage.knownCount;
  })[0];
  const topCoverage = topFinding ? costCoverage(topFinding) : null;
  const policyReady = overview.policy_pass_rate > 0;
  const hasActiveFindings = overview.open_findings_count > 0;
  const portfolioCoverage = overviewCostCoverage({
    knownTotal: overview.total_estimated_cost,
    totalCount: overview.open_findings_count,
    withheldCount: overview.open_cost_withheld_count,
    unknownCount: overview.open_cost_unknown_count,
  });
  const estimateSummary = sourceSummary(findings);
  const nextHref = findings.length > 0 ? `/findings/${topFinding!.id}` : "/settings#license-key";
  const nextLabel = findings.length > 0 ? "Open highest ROI issue" : "Wire the next CI scan";
  const cells = [
    {
      label: hasActiveFindings ? "At-risk portfolio" : "Clean Scan Posture",
      value: (
        <CostEstimateValue
          formattedKnownValue={formatUsd(overview.total_estimated_cost)}
          coverage={portfolioCoverage}
          className={hasActiveFindings ? "text-[hsl(var(--mg-danger))]" : "text-neutral-100"}
          testId="overview-portfolio-cost"
        />
      ),
      helper:
        overview.open_findings_count > 0
          ? `${overview.open_findings_count} active issues from uploaded scans`
          : "No active waste in the current uploaded scan set",
      icon: Gauge,
      tone: hasActiveFindings ? "text-[hsl(var(--mg-danger))]" : "text-neutral-100",
      cleanPulse: !hasActiveFindings,
      portfolio: true,
    },
    {
      label: "Largest single label",
      value: topCoverage ? (
        <CostEstimateValue
          formattedKnownValue={`${formatUsd(topCoverage.knownTotal)}/mo`}
          coverage={topCoverage}
          className="text-[hsl(var(--mg-danger))]"
          testId="overview-largest-cost"
        />
      ) : "—",
      helper: topFinding ? `${topFinding.repository} · ${topFinding.rule_id}` : "No active label waste in uploaded scans",
      icon: Route,
      tone: topFinding ? "text-[hsl(var(--mg-danger))]" : "text-[hsl(var(--mg-info))]",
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
                  {"portfolio" in cell && cell.portfolio && (
                    <span
                      className={cn(
                        "mt-2 inline-flex rounded-full border px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider",
                        estimateSourceTone(estimateSummary.source),
                      )}
                    >
                      {estimateSummary.label}
                    </span>
                  )}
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
